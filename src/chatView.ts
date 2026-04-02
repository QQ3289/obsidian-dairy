import { ItemView, WorkspaceLeaf } from 'obsidian';
import {
	VIEW_TYPE_CHAT,
	SessionPhase,
	SessionState,
	ChatMessage,
	TemplateQuestion,
} from './types';
import type AIDiaryMentorPlugin from './main';

export class ChatView extends ItemView {
	private plugin: AIDiaryMentorPlugin;
	private rootEl: HTMLElement | null = null;
	private messagesContainer: HTMLElement | null = null;
	private inputContainer: HTMLElement | null = null;
	private inputEl: HTMLTextAreaElement | null = null;
	private sendBtn: HTMLElement | null = null;
	private statusEl: HTMLElement | null = null;
	private headerEl: HTMLElement | null = null;
	private isProcessing = false;

	constructor(leaf: WorkspaceLeaf, plugin: AIDiaryMentorPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_CHAT;
	}

	getDisplayText(): string {
		return 'AI日记导师';
	}

	getIcon(): string {
		return 'book-heart';
	}

	async onOpen(): Promise<void> {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass('ai-diary-chat-container');

		// Root wrapper
		this.rootEl = container.createDiv({ cls: 'ai-diary-chat-root' });

		// Header
		this.headerEl = this.rootEl.createDiv({ cls: 'ai-diary-chat-header' });
		this.renderHeader('欢迎使用AI日记导师', null);

		// Messages area
		this.messagesContainer = this.rootEl.createDiv({ cls: 'ai-diary-chat-messages' });

		// Status indicator
		this.statusEl = this.rootEl.createDiv({ cls: 'ai-diary-chat-status' });
		this.statusEl.style.display = 'none';

		// Input area
		this.inputContainer = this.rootEl.createDiv({ cls: 'ai-diary-chat-input-area' });

		this.inputEl = this.inputContainer.createEl('textarea', {
			cls: 'ai-diary-chat-input',
			attr: {
				placeholder: '输入你的回答...',
				rows: '3',
			},
		});

		const buttonRow = this.inputContainer.createDiv({ cls: 'ai-diary-chat-buttons' });

		// Skip button (for Phase A)
		const skipBtn = buttonRow.createEl('button', {
			text: '跳过',
			cls: 'ai-diary-btn-skip',
		});
		skipBtn.addEventListener('click', () => this.handleSkip());

		// Send button
		this.sendBtn = buttonRow.createEl('button', {
			text: '发送',
			cls: 'ai-diary-btn-send mod-cta',
		});
		this.sendBtn.addEventListener('click', () => this.handleSend());

		// Enter to send (Shift+Enter for newline)
		this.inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
			if (e.key === 'Enter' && !e.shiftKey) {
				e.preventDefault();
				this.handleSend();
			}
		});

		// Initial welcome state
		this.renderWelcome();

		// Apply styles
		this.applyStyles();
	}

	async onClose(): Promise<void> {
		this.rootEl = null;
		this.messagesContainer = null;
		this.inputContainer = null;
		this.inputEl = null;
		this.sendBtn = null;
		this.statusEl = null;
		this.headerEl = null;
	}

	// --- Public API for plugin to call ---

	/** Render all messages from session state */
	renderSession(session: SessionState): void {
		if (!this.messagesContainer) return;
		this.messagesContainer.empty();

		for (const msg of session.messages) {
			this.appendMessage(msg);
		}

		this.scrollToBottom();
		this.updatePhaseUI(session.phase);
	}

	/** Append a single message to the view */
	appendChatMessage(msg: ChatMessage): void {
		this.appendMessage(msg);
		this.scrollToBottom();
	}

	/** Update the header with phase info */
	updatePhaseUI(phase: SessionPhase): void {
		if (!this.headerEl) return;

		const phaseLabels: Record<SessionPhase, string> = {
			setup: '准备开始',
			phaseA: '阶段A: 提问',
			phaseB: '阶段B: 深入剖析',
			phaseC: '阶段C: 生成日记',
			completed: '日记已完成',
		};

		const currentQuestion = this.plugin.sessionEngine?.getCurrentQuestion();
		let subtitle = '';
		if (phase === 'phaseA' && currentQuestion) {
			subtitle = `${currentQuestion.titleText} (${currentQuestion.index}/${currentQuestion.total})`;
		}

		this.renderHeader(phaseLabels[phase], subtitle);

		// Toggle input visibility
		if (this.inputContainer) {
			this.inputContainer.style.display = (phase === 'completed' || phase === 'setup') ? 'none' : '';
		}

		// Toggle skip button visibility
		const skipBtn = this.rootEl?.querySelector('.ai-diary-btn-skip') as HTMLElement | null;
		if (skipBtn) {
			skipBtn.style.display = (phase === 'phaseA') ? '' : 'none';
		}
	}

	/** Show loading indicator */
	setLoading(loading: boolean, text?: string): void {
		if (!this.statusEl) return;
		this.isProcessing = loading;

		if (loading) {
			this.statusEl.style.display = '';
			this.statusEl.textContent = text ?? 'AI正在思考...';
			if (this.sendBtn) this.sendBtn.setAttribute('disabled', 'true');
		} else {
			this.statusEl.style.display = 'none';
			this.statusEl.textContent = '';
			if (this.sendBtn) this.sendBtn.removeAttribute('disabled');
		}
	}

	/** Show completed diary with save option */
	showCompletedDiary(diary: string): void {
		if (!this.messagesContainer) return;

		const diaryEl = this.messagesContainer.createDiv({ cls: 'ai-diary-generated' });
		diaryEl.createEl('h3', { text: '生成的日记' });

		const contentEl = diaryEl.createDiv({ cls: 'ai-diary-generated-content' });
		contentEl.innerText = diary;

		const actionsEl = diaryEl.createDiv({ cls: 'ai-diary-generated-actions' });

		const saveBtn = actionsEl.createEl('button', {
			text: '保存到笔记',
			cls: 'mod-cta',
		});
		saveBtn.addEventListener('click', () => {
			this.plugin.saveDiaryToVault(diary);
		});

		const copyBtn = actionsEl.createEl('button', {
			text: '复制到剪贴板',
		});
		copyBtn.addEventListener('click', () => {
			navigator.clipboard.writeText(diary);
			copyBtn.textContent = '已复制!';
			setTimeout(() => { copyBtn.textContent = '复制到剪贴板'; }, 2000);
		});

		this.scrollToBottom();
	}

	// --- Internal Methods ---

	private renderWelcome(): void {
		if (!this.messagesContainer) return;
		this.messagesContainer.empty();

		const welcomeEl = this.messagesContainer.createDiv({ cls: 'ai-diary-welcome' });
		welcomeEl.createEl('h3', { text: 'AI日记导师' });
		welcomeEl.createEl('p', { text: '点击下方按钮开始你的日记之旅' });

		const startBtn = welcomeEl.createEl('button', {
			text: '开始新日记',
			cls: 'mod-cta ai-diary-start-btn',
		});
		startBtn.addEventListener('click', () => {
			this.plugin.startNewDiary();
		});

		if (this.inputContainer) {
			this.inputContainer.style.display = 'none';
		}
	}

	private renderHeader(title: string, subtitle: string | null): void {
		if (!this.headerEl) return;
		this.headerEl.empty();

		this.headerEl.createEl('span', { text: title, cls: 'ai-diary-header-title' });
		if (subtitle) {
			this.headerEl.createEl('span', { text: subtitle, cls: 'ai-diary-header-subtitle' });
		}

		// New diary button (always available)
		const newBtn = this.headerEl.createEl('button', {
			text: '新日记',
			cls: 'ai-diary-header-new-btn',
		});
		newBtn.addEventListener('click', () => {
			this.plugin.startNewDiary();
		});
	}

	private appendMessage(msg: ChatMessage): void {
		if (!this.messagesContainer) return;

		const msgEl = this.messagesContainer.createDiv({
			cls: `ai-diary-message ai-diary-message-${msg.role}`,
		});

		const roleLabel = msg.role === 'mentor' ? '导师' : msg.role === 'user' ? '我' : '系统';
		msgEl.createEl('span', { text: roleLabel, cls: 'ai-diary-message-role' });

		const contentEl = msgEl.createDiv({ cls: 'ai-diary-message-content' });
		contentEl.innerText = msg.content;
	}

	private async handleSend(): Promise<void> {
		if (this.isProcessing || !this.inputEl) return;

		const text = this.inputEl.value.trim();
		if (!text) return;

		this.inputEl.value = '';
		await this.plugin.handleUserInput(text);
	}

	private async handleSkip(): Promise<void> {
		if (this.isProcessing) return;
		await this.plugin.handleSkipQuestion();
	}

	private scrollToBottom(): void {
		if (this.messagesContainer) {
			this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
		}
	}

	private applyStyles(): void {
		const styleEl = document.createElement('style');
		styleEl.id = 'ai-diary-mentor-styles';

		// Only add if not already present
		if (document.getElementById('ai-diary-mentor-styles')) return;

		styleEl.textContent = `
			.ai-diary-chat-root {
				display: flex;
				flex-direction: column;
				height: 100%;
				padding: 0;
			}
			.ai-diary-chat-header {
				display: flex;
				align-items: center;
				gap: 12px;
				padding: 12px 16px;
				border-bottom: 1px solid var(--background-modifier-border);
				flex-shrink: 0;
			}
			.ai-diary-header-title {
				font-weight: 600;
				font-size: 1.1em;
			}
			.ai-diary-header-subtitle {
				color: var(--text-muted);
				font-size: 0.9em;
			}
			.ai-diary-header-new-btn {
				margin-left: auto;
				font-size: 0.85em;
			}
			.ai-diary-chat-messages {
				flex: 1;
				overflow-y: auto;
				padding: 16px;
				display: flex;
				flex-direction: column;
				gap: 12px;
			}
			.ai-diary-chat-status {
				padding: 8px 16px;
				color: var(--text-muted);
				font-style: italic;
				font-size: 0.9em;
				flex-shrink: 0;
			}
			.ai-diary-chat-input-area {
				padding: 12px 16px;
				border-top: 1px solid var(--background-modifier-border);
				flex-shrink: 0;
			}
			.ai-diary-chat-input {
				width: 100%;
				resize: vertical;
				min-height: 60px;
				margin-bottom: 8px;
				font-family: inherit;
				padding: 8px;
				border: 1px solid var(--background-modifier-border);
				border-radius: 4px;
				background: var(--background-primary);
				color: var(--text-normal);
			}
			.ai-diary-chat-buttons {
				display: flex;
				gap: 8px;
				justify-content: flex-end;
			}
			.ai-diary-message {
				padding: 10px 14px;
				border-radius: 8px;
				max-width: 85%;
			}
			.ai-diary-message-mentor {
				background: var(--background-secondary);
				align-self: flex-start;
			}
			.ai-diary-message-user {
				background: var(--interactive-accent);
				color: var(--text-on-accent);
				align-self: flex-end;
			}
			.ai-diary-message-system {
				background: var(--background-modifier-border);
				align-self: center;
				font-size: 0.9em;
				color: var(--text-muted);
			}
			.ai-diary-message-role {
				display: block;
				font-size: 0.75em;
				font-weight: 600;
				margin-bottom: 4px;
				opacity: 0.7;
			}
			.ai-diary-message-content {
				white-space: pre-wrap;
				word-break: break-word;
				line-height: 1.5;
			}
			.ai-diary-welcome {
				display: flex;
				flex-direction: column;
				align-items: center;
				justify-content: center;
				flex: 1;
				gap: 12px;
				padding: 40px;
				text-align: center;
			}
			.ai-diary-welcome h3 {
				margin: 0;
			}
			.ai-diary-start-btn {
				margin-top: 16px;
				padding: 10px 24px;
				font-size: 1em;
			}
			.ai-diary-generated {
				padding: 16px;
				border: 2px solid var(--interactive-accent);
				border-radius: 8px;
				margin-top: 12px;
			}
			.ai-diary-generated h3 {
				margin-top: 0;
			}
			.ai-diary-generated-content {
				white-space: pre-wrap;
				word-break: break-word;
				line-height: 1.6;
				padding: 12px;
				background: var(--background-secondary);
				border-radius: 4px;
				margin-bottom: 12px;
			}
			.ai-diary-generated-actions {
				display: flex;
				gap: 8px;
				justify-content: flex-end;
			}
			.ai-diary-btn-skip {
				font-size: 0.9em;
			}
		`;

		document.head.appendChild(styleEl);
	}
}
