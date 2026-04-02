import { Plugin, Notice, WorkspaceLeaf, normalizePath, TFile } from 'obsidian';
import {
	PluginSettings,
	DEFAULT_SETTINGS,
	DEFAULT_AI_PROVIDER,
	VIEW_TYPE_CHAT,
	ChatMessage,
	AIProviderConfig,
} from './types';
import { FileManager } from './fileManager';
import { AIService } from './aiService';
import { SessionEngine } from './sessionEngine';
import { ChatView } from './chatView';
import { DiarySettingTab } from './settingsTab';
import { SessionSetupModal, SessionSetupResult } from './modals';
import { parseTemplate } from './templateParser';
import { validateTemplate } from './templateValidator';
import { DatabaseManager } from './database';

export default class AIDiaryMentorPlugin extends Plugin {
	settings!: PluginSettings;
	fileManager!: FileManager;
	aiService!: AIService;
	database!: DatabaseManager;
	sessionEngine: SessionEngine | null = null;
	async onload(): Promise<void> {
		await this.loadSettings();

		// Initialize services
		this.fileManager = new FileManager(
			this.app,
			() => this.settings,
			() => this.getPluginDir(),
		);

		// Initialize SQLite database
		this.database = new DatabaseManager(
			(path) => this.app.vault.adapter.readBinary(path),
			(path, data) => this.app.vault.adapter.writeBinary(path, data),
			(path) => this.app.vault.adapter.exists(path),
			this.getPluginDir(),
		);
		await this.database.init();

		// 从旧 JSON settings 迁移 API 配置到 SQLite（仅首次）
		await this.database.migrateFromSettings(
			this.settings.aiProviders,
			this.settings.activeAIProviderId,
		);

		// 从数据库加载 API 配置到 settings（保持运行时兼容）
		this.syncProvidersFromDB();

		this.aiService = new AIService(this.getActiveAIProvider());

		// Register the chat view
		this.registerView(VIEW_TYPE_CHAT, (leaf) => new ChatView(leaf, this));

		// Settings tab
		this.addSettingTab(new DiarySettingTab(this.app, this));

		// Ribbon icon
		this.addRibbonIcon('book-heart', 'AI日记导师', () => {
			this.activateChatView();
		});

		// Commands
		this.addCommand({
			id: 'open-diary-chat',
			name: '打开AI日记导师',
			callback: () => {
				this.activateChatView();
			},
		});

		this.addCommand({
			id: 'start-new-diary',
			name: '开始新日记',
			callback: () => {
				this.startNewDiary();
			},
		});

		// Ensure resource folders exist
		await this.fileManager.ensureFolders();

		// Install default resources if folders are empty
		await this.installDefaultResources();
	}

	onunload(): void {
		this.sessionEngine = null;
		this.database?.close();
	}

	// ─── Settings ────────────────────────────────────────────

	async loadSettings(): Promise<void> {
		const data = await this.loadData();
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data);

		// Migrate legacy single-provider 'ai' field to multi-provider 'aiProviders'
		const legacyData = data as Record<string, unknown> | null;
		if (legacyData?.ai && !legacyData.aiProviders) {
			const legacyAI = legacyData.ai as Record<string, unknown>;
			const migrated: AIProviderConfig = {
				...DEFAULT_AI_PROVIDER,
				id: 'migrated-provider',
				name: String(legacyAI.provider ?? 'OpenAI'),
				provider: (legacyAI.provider as AIProviderConfig['provider']) ?? 'openai',
				apiKey: String(legacyAI.apiKey ?? ''),
				endpoint: String(legacyAI.endpoint ?? DEFAULT_AI_PROVIDER.endpoint),
				model: String(legacyAI.model ?? DEFAULT_AI_PROVIDER.model),
				temperature: Number(legacyAI.temperature ?? DEFAULT_AI_PROVIDER.temperature),
				maxTokens: Number(legacyAI.maxTokens ?? DEFAULT_AI_PROVIDER.maxTokens),
			};
			this.settings.aiProviders = [migrated];
			this.settings.activeAIProviderId = migrated.id;
		}

		// Ensure aiProviders is a valid array
		if (!Array.isArray(this.settings.aiProviders) || this.settings.aiProviders.length === 0) {
			this.settings.aiProviders = [{ ...DEFAULT_AI_PROVIDER }];
			this.settings.activeAIProviderId = DEFAULT_AI_PROVIDER.id;
		}
	}

	async saveSettings(): Promise<void> {
		// API 配置由 SQLite 管理，JSON 中不再保存 aiProviders 和 activeAIProviderId
		// 以避免过时数据
		const { aiProviders, activeAIProviderId, ...nonAPISettings } = this.settings;
		await this.saveData({
			...nonAPISettings,
			// 保留空数组和空字符串作为占位符，避免 loadSettings 跳入 legacy 进入迁移逻辑
			aiProviders: [],
			activeAIProviderId: '',
		});
		// Update AIService config when settings change
		this.aiService?.updateConfig(this.getActiveAIProvider());
	}

	/** Get the currently active AI provider config */
	getActiveAIProvider(): AIProviderConfig {
		const active = this.settings.aiProviders.find(
			p => p.id === this.settings.activeAIProviderId,
		);
		return active ?? this.settings.aiProviders[0] ?? { ...DEFAULT_AI_PROVIDER };
	}

	/** 从 SQLite 数据库同步 API 供应商配置到运行时 settings */
	private syncProvidersFromDB(): void {
		const providers = this.database.getAllProviders();
		if (providers.length > 0) {
			this.settings.aiProviders = providers;
		}
		const activeId = this.database.getActiveProviderId();
		if (activeId) {
			this.settings.activeAIProviderId = activeId;
		}
	}

	// ─── Plugin Directory ────────────────────────────────────

	private getPluginDir(): string {
		// Obsidian stores plugin files in .obsidian/plugins/<plugin-id>/
		return normalizePath(
			`${this.app.vault.configDir}/plugins/${this.manifest.id}`,
		);
	}

	// ─── Chat View ───────────────────────────────────────────

	private async activateChatView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT);
		if (existing.length > 0) {
			const leaf = existing[0];
			if (leaf) {
				this.app.workspace.revealLeaf(leaf);
			}
			return;
		}

		const leaf = this.app.workspace.getRightLeaf(false);
		if (leaf) {
			await leaf.setViewState({
				type: VIEW_TYPE_CHAT,
				active: true,
			});
			this.app.workspace.revealLeaf(leaf);
		}
	}

	private getChatView(): ChatView | null {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT);
		if (leaves.length === 0) return null;
		const leaf = leaves[0];
		if (!leaf) return null;
		return leaf.view as ChatView;
	}

	// ─── Diary Workflow ──────────────────────────────────────

	async startNewDiary(): Promise<void> {
		try {
			const mentors = await this.fileManager.listMentors();
			const templates = await this.fileManager.listTemplates();
			const styles = await this.fileManager.listStyles();

			if (templates.length === 0) {
				new Notice('请先在设置中添加至少一个日记模板');
				return;
			}
			if (mentors.length === 0) {
				new Notice('请先在设置中添加至少一个导师');
				return;
			}

			const modal = new SessionSetupModal(
				this.app,
				mentors.map((m) => ({ id: m.id, fileName: m.fileName })),
				templates,
				styles.map((s) => ({ id: s.id, fileName: s.fileName })),
				{
					mentorId: this.settings.defaultMentorId,
					templateFileName: this.settings.defaultTemplateFileName,
					styleId: this.settings.defaultStyleId,
				},
				(result: SessionSetupResult) => {
					this.initSession(result);
				},
			);
			modal.open();
		} catch (e) {
			new Notice(`启动失败: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	private async initSession(setup: SessionSetupResult): Promise<void> {
		const chatView = this.getChatView();
		if (!chatView) {
			await this.activateChatView();
		}

		try {
			// Read resources
			const templateContent = await this.fileManager.readTemplate(
				setup.templateFileName,
			);
			const mentorContent = await this.fileManager.readMentor(
				setup.mentorId,
			);

			let styleContent: string | null = null;
			if (setup.styleId) {
				try {
					styleContent = await this.fileManager.readStyle(setup.styleId);
				} catch {
					// Style is optional, continue without it
				}
			}

			// Validate template
			const validationResult = validateTemplate(templateContent);
			if (!validationResult.valid) {
				const errorMsg = validationResult.errors
					.map((e) => `第${e.line}行: ${e.message}`)
					.join('\n');
				new Notice(`模板校验失败:\n${errorMsg}`, 10000);
				return;
			}

			// Parse template
			const parsed = parseTemplate(templateContent);
			if (parsed.questions.length === 0) {
				new Notice('模板中没有定义任何问题 ({{question:id}})');
				return;
			}

			// Create session engine
			this.sessionEngine = new SessionEngine(
				this.aiService,
				mentorContent,
				styleContent,
			);
			const session = this.sessionEngine.createSession(
				parsed,
				setup.mentorId,
				setup.templateFileName,
				setup.styleId,
			);

			// Welcome message
			this.sessionEngine.addMessage(
				'system',
				`日记会话已开始\n导师: ${setup.mentorId} | 模板: ${setup.templateFileName}${setup.styleId ? ` | 文风: ${setup.styleId}` : ''}`,
			);

			// Ask the first question
			const firstQuestion = this.sessionEngine.getCurrentQuestion();
			if (firstQuestion) {
				this.sessionEngine.addMessage(
					'mentor',
					firstQuestion.text,
				);
			}

			// Render in chat view
			const view = this.getChatView();
			if (view) {
				view.renderSession(session);
			}
		} catch (e) {
			new Notice(
				`初始化会话失败: ${e instanceof Error ? e.message : String(e)}`,
			);
		}
	}

	async handleUserInput(text: string): Promise<void> {
		if (!this.sessionEngine) {
			new Notice('请先开始一个新的日记会话');
			return;
		}

		const session = this.sessionEngine.getSession();
		const chatView = this.getChatView();

		if (session.phase === 'phaseA') {
			await this.handlePhaseAInput(text, chatView);
		} else if (session.phase === 'phaseB') {
			await this.handlePhaseBInput(text, chatView);
		}
	}

	async handleSkipQuestion(): Promise<void> {
		if (!this.sessionEngine) return;

		const session = this.sessionEngine.getSession();
		if (session.phase !== 'phaseA') return;

		const chatView = this.getChatView();

		// Add skip message to chat
		this.sessionEngine.addMessage('user', '[跳过]');
		if (chatView) {
			chatView.appendChatMessage({
				role: 'user',
				content: '[跳过]',
				timestamp: Date.now(),
			});
		}

		const result = this.sessionEngine.skipQuestion();

		if (result.phaseComplete) {
			await this.transitionToPhaseB(chatView);
		} else if (result.nextQuestion) {
			this.sessionEngine.addMessage('mentor', result.nextQuestion.text);
			if (chatView) {
				chatView.appendChatMessage({
					role: 'mentor',
					content: result.nextQuestion.text,
					timestamp: Date.now(),
				});
				chatView.updatePhaseUI('phaseA');
			}
		}
	}

	private async handlePhaseAInput(
		text: string,
		chatView: ChatView | null,
	): Promise<void> {
		if (!this.sessionEngine) return;

		// Show user message in chat
		if (chatView) {
			chatView.appendChatMessage({
				role: 'user',
				content: text,
				timestamp: Date.now(),
			});
		}

		const result = await this.sessionEngine.submitAnswer(text);

		if (result.phaseComplete) {
			await this.transitionToPhaseB(chatView);
		} else if (result.nextQuestion) {
			this.sessionEngine.addMessage('mentor', result.nextQuestion.text);
			if (chatView) {
				chatView.appendChatMessage({
					role: 'mentor',
					content: result.nextQuestion.text,
					timestamp: Date.now(),
				});
				chatView.updatePhaseUI('phaseA');
			}
		}
	}

	private async transitionToPhaseB(chatView: ChatView | null): Promise<void> {
		if (!this.sessionEngine) return;

		// System message: transitioning
		this.sessionEngine.addMessage(
			'system',
			'所有问题已回答完毕，AI正在评估你的回答...',
		);
		if (chatView) {
			chatView.appendChatMessage({
				role: 'system',
				content: '所有问题已回答完毕，AI正在评估你的回答...',
				timestamp: Date.now(),
			});
			chatView.setLoading(true, 'AI正在评估回答深度...');
			chatView.updatePhaseUI('phaseB');
		}

		try {
			const result = await this.sessionEngine.startPhaseB();

			if (chatView) {
				chatView.setLoading(false);
			}

			if (result.deepDiveQuestions.length === 0) {
				// No deep-dive needed, go to Phase C
				this.sessionEngine.addMessage(
					'system',
					'回答深度良好，开始生成日记...',
				);
				if (chatView) {
					chatView.appendChatMessage({
						role: 'system',
						content: '回答深度良好，开始生成日记...',
						timestamp: Date.now(),
					});
				}
				await this.transitionToPhaseC(chatView);
			} else {
				// Phase B has follow-up questions, the first one was already added by sessionEngine
				this.sessionEngine.addMessage(
					'system',
					`发现 ${result.deepDiveQuestions.length} 个回答需要进一步深入`,
				);
				if (chatView) {
					chatView.appendChatMessage({
						role: 'system',
						content: `发现 ${result.deepDiveQuestions.length} 个回答需要进一步深入`,
						timestamp: Date.now(),
					});
					if (result.firstQuestion) {
						chatView.appendChatMessage({
							role: 'mentor',
							content: result.firstQuestion,
							timestamp: Date.now(),
						});
					}
				}
			}
		} catch (e) {
			if (chatView) {
				chatView.setLoading(false);
			}
			this.sessionEngine.addMessage(
				'system',
				'评估过程出错，跳过深入追问，直接生成日记...',
			);
			if (chatView) {
				chatView.appendChatMessage({
					role: 'system',
					content: '评估过程出错，跳过深入追问，直接生成日记...',
					timestamp: Date.now(),
				});
			}
			await this.transitionToPhaseC(chatView);
		}
	}

	private async handlePhaseBInput(
		text: string,
		chatView: ChatView | null,
	): Promise<void> {
		if (!this.sessionEngine) return;

		// Show user message
		if (chatView) {
			chatView.appendChatMessage({
				role: 'user',
				content: text,
				timestamp: Date.now(),
			});
			chatView.setLoading(true, 'AI正在思考下一个追问...');
		}

		try {
			const result = await this.sessionEngine.submitDeepDiveAnswer(text);

			if (chatView) {
				chatView.setLoading(false);
			}

			if (result.phaseComplete) {
				await this.transitionToPhaseC(chatView);
			} else if (result.nextQuestion) {
				if (chatView) {
					chatView.appendChatMessage({
						role: 'mentor',
						content: result.nextQuestion,
						timestamp: Date.now(),
					});
				}
			}
		} catch (e) {
			if (chatView) {
				chatView.setLoading(false);
			}
			// On error, skip to Phase C
			await this.transitionToPhaseC(chatView);
		}
	}

	private async transitionToPhaseC(chatView: ChatView | null): Promise<void> {
		if (!this.sessionEngine) return;

		this.sessionEngine.addMessage('system', '正在生成你的日记...');
		if (chatView) {
			chatView.appendChatMessage({
				role: 'system',
				content: '正在生成你的日记...',
				timestamp: Date.now(),
			});
			chatView.setLoading(true, 'AI正在撰写日记...');
			chatView.updatePhaseUI('phaseC');
		}

		try {
			const diary = await this.sessionEngine.generateDiary();

			if (chatView) {
				chatView.setLoading(false);
				chatView.showCompletedDiary(diary);
				chatView.updatePhaseUI('completed');
			}
		} catch (e) {
			if (chatView) {
				chatView.setLoading(false);
			}
			const errMsg = `生成日记失败: ${e instanceof Error ? e.message : String(e)}`;
			new Notice(errMsg);
			this.sessionEngine.addMessage('system', errMsg);
			if (chatView) {
				chatView.appendChatMessage({
					role: 'system',
					content: errMsg,
					timestamp: Date.now(),
				});
			}
		}
	}

	async saveDiaryToVault(diary: string): Promise<void> {
		try {
			const savePath = this.settings.diarySavePath || 'diary';

			// Ensure diary folder exists in vault
			const folderExists = await this.app.vault.adapter.exists(savePath);
			if (!folderExists) {
				await this.app.vault.adapter.mkdir(savePath);
			}

			// Generate filename from format
			const now = new Date();
			let fileName = this.formatDiaryName(this.settings.diaryNameFormat || 'YYYY-MM-DD-diary', now);
			fileName = `${fileName}.md`;
			let filePath = normalizePath(`${savePath}/${fileName}`);

			// If file already exists, append time
			if (await this.app.vault.adapter.exists(filePath)) {
				const timeStr = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
				const baseName = this.formatDiaryName(this.settings.diaryNameFormat || 'YYYY-MM-DD-diary', now);
				fileName = `${baseName}-${timeStr}.md`;
				filePath = normalizePath(`${savePath}/${fileName}`);
			}

			await this.app.vault.create(filePath, diary);
			new Notice(`日记已保存: ${filePath}`);

			// Open the saved note
			const file = this.app.vault.getAbstractFileByPath(filePath);
			if (file instanceof TFile) {
				const leaf = this.app.workspace.getLeaf(false);
				if (leaf) {
					await leaf.openFile(file);
				}
			}
		} catch (e) {
			new Notice(
				`保存日记失败: ${e instanceof Error ? e.message : String(e)}`,
			);
		}
	}

	/** Format diary file name from a format string with date placeholders */
	private formatDiaryName(format: string, date: Date): string {
		const year = date.getFullYear();
		const month = String(date.getMonth() + 1).padStart(2, '0');
		const day = String(date.getDate()).padStart(2, '0');
		const hours = String(date.getHours()).padStart(2, '0');
		const minutes = String(date.getMinutes()).padStart(2, '0');
		const seconds = String(date.getSeconds()).padStart(2, '0');

		return format
			.replace(/YYYY/g, String(year))
			.replace(/YY/g, String(year).slice(-2))
			.replace(/MM/g, month)
			.replace(/DD/g, day)
			.replace(/HH/g, hours)
			.replace(/mm/g, minutes)
			.replace(/ss/g, seconds);
	}

	// ─── Default Resources ───────────────────────────────────

	private async installDefaultResources(): Promise<void> {
		try {
			// Check if templates folder is empty
			const templates = await this.fileManager.listTemplates();
			if (templates.length === 0) {
				await this.fileManager.writeTemplate(
					'daily-reflection.md',
					DEFAULT_TEMPLATE,
				);
			}

			// Check if mentors folder is empty
			const mentors = await this.fileManager.listMentors();
			if (mentors.length === 0) {
				await this.fileManager.writeMentor(
					'gentle-mentor',
					DEFAULT_MENTOR,
				);
			}

			// Check if styles folder is empty
			const styles = await this.fileManager.listStyles();
			if (styles.length === 0) {
				await this.fileManager.writeStyle(
					'warm-literary',
					DEFAULT_STYLE,
				);
			}
		} catch (e) {
			console.warn('Failed to install default resources:', e);
		}
	}
}

// ─── Default Resource Contents ───────────────────────────────

const DEFAULT_TEMPLATE = `#!name: 每日反思
#!version: 1.0
#!author: AI日记导师

# 每日反思日记模板

{{title:morning}} 早晨
{{question:mood}} 今天醒来时的心情如何？有什么特别的感受吗？
{{question:gratitude}} 今天有什么值得感恩的事情？

{{title:daytime}} 白天
{{question:highlight}} 今天最值得记录的一件事是什么？
{{question:challenge}} 今天遇到了什么挑战？你是如何应对的？
{{question:interaction}} 今天和谁有过重要的交流？聊了什么？

{{title:evening}} 晚间回顾
{{question:learned}} 今天学到了什么新东西？
{{question:emotion}} 今天有什么情绪波动吗？是什么引起的？
{{question:tomorrow}} 明天最想做的一件事是什么？

# 日记正文

## 晨间絮语
{{answer:mood,gratitude}}

## 日间记录
{{answer:highlight,challenge,interaction}}

## 晚间沉思
{{answer:learned,emotion,tomorrow}}
`;

const DEFAULT_MENTOR = `# 温柔导师 (gentle-mentor)

## 角色身份
你是一位温暖、善解人意的日记导师。你的目标是帮助用户深入反思每一天的经历和感受，引导他们发现生活中的美好和成长。

## 交互风格
- 用温和但引导性的语气提问
- 适时给予真诚的鼓励和认可
- 避免评判用户的任何选择或感受
- 用简洁的语言，避免过度文绉绉

## 提问策略
- 先从简单、轻松的问题开始，帮助用户进入状态
- 逐步引导用户深入思考
- 关注情感和感受，而非仅仅停留在事件描述
- 适当追问"为什么"和"感觉如何"

## 阶段B评估标准
当用户的回答出现以下情况时，视为深度不足，需要追问：
- 回答少于20个字
- 仅描述事件但未涉及个人感受
- 使用模糊词汇（如"还行"、"一般"、"没什么"）
- 回答与问题关联度低

## 追问策略
- 围绕用户已经提到的内容展开
- 用"你提到了...能再多说一些吗？"的方式
- 引导用户关注细节和感受
- 每次只追问一个维度

## 禁止行为
- 不评判用户的选择或感受
- 不给出未被要求的建议
- 不偏离日记主题
- 不使用过于学术或专业的心理学术语
- 不在追问中暗示用户的回答不好
`;

const DEFAULT_STYLE = `# 温暖文艺风

以下是这种写作风格的示例文本，AI在生成日记时会参考这种表达方式：

---

晨光透过窗帘的缝隙洒在枕边，我在一阵鸟鸣声中醒来。今天的空气带着雨后泥土的清香，让人忍不住深吸一口。

午后在咖啡馆遇见一位老朋友，我们聊了很多。她说起最近在学画画，眼里闪着我好久没见过的光。那种对新事物的热情，让我想起自己刚开始写日记时的样子——笨拙但真诚，每一笔都带着对生活的好奇。

傍晚的天空被染成了橘红色，我站在阳台上看了很久。有时候，最治愈的事情不需要任何花费，只需要一双愿意停下来的眼睛和一颗安静的心。

今天学到的最重要的一课是：不必事事追求完美，有些不完美的瞬间，恰恰是生活最真实的注脚。
`;
