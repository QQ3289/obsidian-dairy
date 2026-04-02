import { App, PluginSettingTab, Setting, Notice } from 'obsidian';
import type AIDiaryMentorPlugin from './main';
import { PluginSettings, AIProvider, AIProviderConfig, DEFAULT_AI_PROVIDER, MentorInfo, StyleInfo, ValidationResult } from './types';
import { ConfirmModal, TextEditorModal, InputModal, PreviewModal } from './modals';
import { validateTemplate } from './templateValidator';

type SettingsSection = 'api' | 'diary' | 'mentor' | 'template' | 'style';

export class DiarySettingTab extends PluginSettingTab {
	plugin: AIDiaryMentorPlugin;
	private activeSection: SettingsSection = 'api';

	constructor(app: App, plugin: AIDiaryMentorPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass('ai-diary-settings');

		containerEl.createEl('h1', { text: 'AI日记导师 设置' });

		// Navigation tabs
		const navEl = containerEl.createDiv({ cls: 'ai-diary-settings-nav' });
		const sections: Array<{ key: SettingsSection; label: string }> = [
			{ key: 'api', label: 'API配置' },
			{ key: 'diary', label: '日记设置' },
			{ key: 'mentor', label: '导师管理' },
			{ key: 'template', label: '模板管理' },
			{ key: 'style', label: '文风管理' },
		];

		for (const section of sections) {
			const tabEl = navEl.createEl('button', {
				text: section.label,
				cls: `ai-diary-settings-tab ${this.activeSection === section.key ? 'is-active' : ''}`,
			});
			tabEl.addEventListener('click', () => {
				this.activeSection = section.key;
				this.display();
			});
		}

		// Content area
		const contentEl = containerEl.createDiv({ cls: 'ai-diary-settings-content' });

		switch (this.activeSection) {
			case 'api':
				this.renderAPISettings(contentEl);
				break;
			case 'diary':
				this.renderDiarySettings(contentEl);
				break;
			case 'mentor':
				this.renderMentorSettings(contentEl);
				break;
			case 'template':
				this.renderTemplateSettings(contentEl);
				break;
			case 'style':
				this.renderStyleSettings(contentEl);
				break;
		}

		this.applySettingsStyles();
	}

	// --- API Settings (Multi-Provider) ---

	private renderAPISettings(containerEl: HTMLElement): void {
		containerEl.createEl('h2', { text: 'API配置' });

		// ─── Provider list ───────────────────────────────────
		const listEl = containerEl.createDiv({ cls: 'ai-diary-resource-list' });
		listEl.createEl('h3', { text: '供应商列表' });

		// Add provider button
		new Setting(listEl)
			.addButton(button => {
				button
					.setButtonText('+ 添加供应商')
					.setCta()
					.onClick(() => {
						new InputModal(
							this.app,
							'添加供应商',
							'输入供应商名称（如 My OpenAI、Claude Pro）',
							'',
							async (name) => {
								if (!name) return;
								const newProvider: AIProviderConfig = {
									...DEFAULT_AI_PROVIDER,
									id: `provider-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
									name,
								};
								// 写入 SQLite
								await this.plugin.database.upsertProvider(newProvider);
								// 如果是第一个供应商，自动设为当前
								const allProviders = this.plugin.database.getAllProviders();
								if (allProviders.length === 1) {
									await this.plugin.database.setActiveProviderId(newProvider.id);
								}
								// 同步到运行时 settings
								this.syncDBToSettings();
								await this.plugin.saveSettings();
								new Notice(`供应商 "${name}" 已添加`);
								this.display();
							},
						).open();
					});
			});

		// Render each provider item
		for (const provider of this.plugin.settings.aiProviders) {
			const isActive = provider.id === this.plugin.settings.activeAIProviderId;
			const itemEl = listEl.createDiv({ cls: 'ai-diary-resource-item' });

			const infoEl = itemEl.createDiv({ cls: 'ai-diary-resource-info' });
			const nameEl = infoEl.createEl('span', {
				cls: 'ai-diary-resource-name',
			});
			nameEl.textContent = provider.name;
			if (isActive) {
				const badge = nameEl.createEl('span', {
					text: ' [当前]',
					cls: 'ai-diary-provider-active-badge',
				});
			}
			infoEl.createEl('span', {
				text: `${provider.provider} | ${provider.model} | ${provider.endpoint}`,
				cls: 'ai-diary-resource-desc',
			});

			const actionsEl = itemEl.createDiv({ cls: 'ai-diary-resource-actions' });

			// Switch to this provider
			if (!isActive) {
				const switchBtn = actionsEl.createEl('button', { text: '切换为当前' });
				switchBtn.addEventListener('click', async () => {
					await this.plugin.database.setActiveProviderId(provider.id);
					this.syncDBToSettings();
					await this.plugin.saveSettings();
					new Notice(`已切换到供应商 "${provider.name}"`);
					this.display();
				});
			}

			// Delete (cannot delete last provider)
			const deleteBtn = actionsEl.createEl('button', { text: '删除', cls: 'mod-warning' });
			deleteBtn.addEventListener('click', () => {
				if (this.plugin.settings.aiProviders.length <= 1) {
					new Notice('至少需要保留一个供应商配置');
					return;
				}
				new ConfirmModal(
					this.app,
					'删除供应商',
					`确定要删除供应商 "${provider.name}" 吗？此操作不可撤销。`,
					async () => {
						await this.plugin.database.deleteProvider(provider.id);
						// 如果删除的是当前供应商，切换到第一个
						if (this.plugin.database.getActiveProviderId() === provider.id) {
							const remaining = this.plugin.database.getAllProviders();
							const first = remaining[0];
							await this.plugin.database.setActiveProviderId(first?.id ?? '');
						}
						this.syncDBToSettings();
						await this.plugin.saveSettings();
						new Notice(`供应商 "${provider.name}" 已删除`);
						this.display();
					},
				).open();
			});
		}

		// ─── Active provider config ─────────────────────────
		const activeProvider = this.plugin.settings.aiProviders.find(
			p => p.id === this.plugin.settings.activeAIProviderId,
		);
		if (!activeProvider) return;

		const configSection = containerEl.createDiv({ cls: 'ai-diary-provider-config-section' });
		configSection.createEl('h3', { text: `当前配置: ${activeProvider.name}` });

		new Setting(configSection)
			.setName('AI提供商')
			.setDesc('选择AI服务提供商类型')
			.addDropdown(dropdown => {
				dropdown
					.addOption('openai', 'OpenAI')
					.addOption('anthropic', 'Anthropic')
					.addOption('custom', '自定义 (OpenAI兼容)')
					.setValue(activeProvider.provider)
					.onChange(async (value) => {
						activeProvider.provider = value as AIProvider;
						// Set default endpoints
						if (value === 'openai') {
							activeProvider.endpoint = 'https://api.openai.com/v1';
						} else if (value === 'anthropic') {
							activeProvider.endpoint = 'https://api.anthropic.com';
						}
						await this.plugin.database.upsertProvider(activeProvider);
						this.syncDBToSettings();
						await this.plugin.saveSettings();
						this.display();
					});
			});

		new Setting(configSection)
			.setName('API密钥')
			.setDesc('输入你的API密钥（安全存储在本地）')
			.addText(text => {
				text
					.setPlaceholder('sk-...')
					.setValue(activeProvider.apiKey)
					.onChange(async (value) => {
						activeProvider.apiKey = value;
						await this.plugin.database.upsertProvider(activeProvider);
						this.syncDBToSettings();
						await this.plugin.saveSettings();
					});
				text.inputEl.type = 'password';
				text.inputEl.style.width = '300px';
			});

		new Setting(configSection)
			.setName('API端点')
			.setDesc('API服务地址')
			.addText(text => {
				text
					.setPlaceholder('https://api.openai.com/v1')
					.setValue(activeProvider.endpoint)
					.onChange(async (value) => {
						activeProvider.endpoint = value;
						await this.plugin.database.upsertProvider(activeProvider);
						this.syncDBToSettings();
						await this.plugin.saveSettings();
					});
				text.inputEl.style.width = '300px';
			});

		new Setting(configSection)
			.setName('模型')
			.setDesc('使用的AI模型名称')
			.addText(text => {
				text
					.setPlaceholder('gpt-4o-mini')
					.setValue(activeProvider.model)
					.onChange(async (value) => {
						activeProvider.model = value;
						await this.plugin.database.upsertProvider(activeProvider);
						this.syncDBToSettings();
						await this.plugin.saveSettings();
					});
			});

		new Setting(configSection)
			.setName('温度')
			.setDesc('控制回复的创造性 (0.0-2.0)')
			.addSlider(slider => {
				slider
					.setLimits(0, 2, 0.1)
					.setValue(activeProvider.temperature)
					.setDynamicTooltip()
					.onChange(async (value) => {
						activeProvider.temperature = value;
						await this.plugin.database.upsertProvider(activeProvider);
						this.syncDBToSettings();
						await this.plugin.saveSettings();
					});
			});

		new Setting(configSection)
			.setName('最大输出长度')
			.setDesc('AI回复的最大token数')
			.addText(text => {
				text
					.setPlaceholder('4096')
					.setValue(String(activeProvider.maxTokens))
					.onChange(async (value) => {
						const num = parseInt(value, 10);
						if (!isNaN(num) && num > 0) {
							activeProvider.maxTokens = num;
							await this.plugin.database.upsertProvider(activeProvider);
							this.syncDBToSettings();
							await this.plugin.saveSettings();
						}
					});
			});

		// Connection test
		new Setting(configSection)
			.setName('连接测试')
			.setDesc('测试当前供应商的API连接是否正常')
			.addButton(button => {
				button
					.setButtonText('测试连接')
					.setCta()
					.onClick(async () => {
						button.setButtonText('测试中...');
						button.setDisabled(true);
						try {
							const result = await this.plugin.aiService.testConnection();
							if (result.success) {
								new Notice('连接成功!');
							} else {
								new Notice(`连接失败: ${result.error ?? '未知错误'}`);
							}
						} catch (e) {
							new Notice(`连接失败: ${e instanceof Error ? e.message : String(e)}`);
						} finally {
							button.setButtonText('测试连接');
							button.setDisabled(false);
						}
					});
			});
	}

	// --- Diary Settings ---

	private renderDiarySettings(containerEl: HTMLElement): void {
		containerEl.createEl('h2', { text: '日记设置' });

		new Setting(containerEl)
			.setName('日记存储位置')
			.setDesc('日记文件在Vault中的保存路径')
			.addText(text => {
				text
					.setPlaceholder('diary')
					.setValue(this.plugin.settings.diarySavePath)
					.onChange(async (value) => {
						this.plugin.settings.diarySavePath = value || 'diary';
						await this.plugin.saveSettings();
					});
			});

		// Diary name format with live preview
		const formatSetting = new Setting(containerEl)
			.setName('日记名称格式')
			.setDesc('日记文件的命名格式（支持日期占位符）')
			.addText(text => {
				text
					.setPlaceholder('YYYY-MM-DD-diary')
					.setValue(this.plugin.settings.diaryNameFormat)
					.onChange(async (value) => {
						this.plugin.settings.diaryNameFormat = value || 'YYYY-MM-DD-diary';
						await this.plugin.saveSettings();
						// Update preview
						this.updateFormatPreview(previewEl, value || 'YYYY-MM-DD-diary');
					});
			})
			.addButton(button => {
				button
					.setButtonText('查看格式说明')
					.onClick(() => {
						new PreviewModal(this.app, '日记名称格式说明', NAME_FORMAT_HELP).open();
					});
			});

		// Live preview element
		const previewEl = containerEl.createDiv({ cls: 'ai-diary-format-preview' });
		this.updateFormatPreview(previewEl, this.plugin.settings.diaryNameFormat || 'YYYY-MM-DD-diary');
	}

	/** Update the live preview of the diary name format */
	private updateFormatPreview(el: HTMLElement, format: string): void {
		const now = new Date();
		const year = now.getFullYear();
		const month = String(now.getMonth() + 1).padStart(2, '0');
		const day = String(now.getDate()).padStart(2, '0');
		const hours = String(now.getHours()).padStart(2, '0');
		const minutes = String(now.getMinutes()).padStart(2, '0');
		const seconds = String(now.getSeconds()).padStart(2, '0');

		const preview = format
			.replace(/YYYY/g, String(year))
			.replace(/YY/g, String(year).slice(-2))
			.replace(/MM/g, month)
			.replace(/DD/g, day)
			.replace(/HH/g, hours)
			.replace(/mm/g, minutes)
			.replace(/ss/g, seconds);

		el.empty();
		el.createEl('span', {
			text: `预览: ${preview}.md`,
			cls: 'ai-diary-resource-desc',
		});
	}

	// --- Mentor Settings ---

	private renderMentorSettings(containerEl: HTMLElement): void {
		containerEl.createEl('h2', { text: '导师管理' });

		new Setting(containerEl)
			.setName('导师文件夹')
			.setDesc(`插件目录下的导师文件夹路径`)
			.addText(text => {
				text
					.setPlaceholder('mentors')
					.setValue(this.plugin.settings.mentorsPath)
					.onChange(async (value) => {
						this.plugin.settings.mentorsPath = value || 'mentors';
						await this.plugin.saveSettings();
					});
			})
			.addButton(button => {
				button
					.setButtonText('打开文件夹')
					.onClick(() => {
						this.openResourceFolder(this.plugin.fileManager.getMentorsPath());
					});
			});

		new Setting(containerEl)
			.setName('默认导师')
			.setDesc('创建新日记时默认选中的导师')
			.addText(text => {
				text
					.setPlaceholder('导师ID')
					.setValue(this.plugin.settings.defaultMentorId)
					.onChange(async (value) => {
						this.plugin.settings.defaultMentorId = value;
						await this.plugin.saveSettings();
					});
			});

		// Mentor list
		const listEl = containerEl.createDiv({ cls: 'ai-diary-resource-list' });
		listEl.createEl('h3', { text: '可用导师' });

		// Add button
		new Setting(listEl)
			.addButton(button => {
				button
					.setButtonText('+ 新建导师')
					.setCta()
					.onClick(() => {
						new InputModal(
							this.app,
							'新建导师',
							'输入导师ID（英文，如 gentle-mentor）',
							'',
							async (id) => {
								if (!id) return;
								new TextEditorModal(
									this.app,
									`编辑导师: ${id}`,
									this.getDefaultMentorContent(id),
									'在此输入导师的System Prompt...',
									async (content) => {
										await this.plugin.fileManager.writeMentor(id, content);
										new Notice(`导师 "${id}" 已创建`);
										this.display();
									}
								).open();
							}
						).open();
					});
			});

		// Load and display mentors
		this.loadMentorList(listEl);
	}

	private async loadMentorList(containerEl: HTMLElement): Promise<void> {
		try {
			const mentors = await this.plugin.fileManager.listMentors();

			if (mentors.length === 0) {
				containerEl.createEl('p', {
					text: '暂无导师文件。点击"新建导师"添加。',
					cls: 'ai-diary-empty-hint',
				});
				return;
			}

			for (const mentor of mentors) {
				const itemEl = containerEl.createDiv({ cls: 'ai-diary-resource-item' });

				const infoEl = itemEl.createDiv({ cls: 'ai-diary-resource-info' });
				infoEl.createEl('span', {
					text: mentor.id,
					cls: 'ai-diary-resource-name',
				});
				infoEl.createEl('span', {
					text: `${mentor.content.substring(0, 80)}...`,
					cls: 'ai-diary-resource-desc',
				});

				const actionsEl = itemEl.createDiv({ cls: 'ai-diary-resource-actions' });

				// Preview
				const previewBtn = actionsEl.createEl('button', { text: '预览' });
				previewBtn.addEventListener('click', () => {
					new PreviewModal(this.app, `导师: ${mentor.id}`, mentor.content).open();
				});

				// Edit
				const editBtn = actionsEl.createEl('button', { text: '编辑' });
				editBtn.addEventListener('click', () => {
					new TextEditorModal(
						this.app,
						`编辑导师: ${mentor.id}`,
						mentor.content,
						'System Prompt...',
						async (content) => {
							await this.plugin.fileManager.writeMentor(mentor.id, content);
							new Notice(`导师 "${mentor.id}" 已更新`);
							this.display();
						}
					).open();
				});

				// Delete
				const deleteBtn = actionsEl.createEl('button', { text: '删除', cls: 'mod-warning' });
				deleteBtn.addEventListener('click', () => {
					new ConfirmModal(
						this.app,
						'删除导师',
						`确定要删除导师 "${mentor.id}" 吗？此操作不可撤销。`,
						async () => {
							await this.plugin.fileManager.deleteMentor(mentor.id);
							new Notice(`导师 "${mentor.id}" 已删除`);
							this.display();
						}
					).open();
				});
			}
		} catch (e) {
			containerEl.createEl('p', {
				text: `加载导师列表失败: ${e instanceof Error ? e.message : String(e)}`,
				cls: 'ai-diary-error-hint',
			});
		}
	}

	// --- Template Settings ---

	private renderTemplateSettings(containerEl: HTMLElement): void {
		containerEl.createEl('h2', { text: '模板管理' });

		new Setting(containerEl)
			.setName('模板文件夹')
			.setDesc('插件目录下的模板文件夹路径')
			.addText(text => {
				text
					.setPlaceholder('templates')
					.setValue(this.plugin.settings.templatesPath)
					.onChange(async (value) => {
						this.plugin.settings.templatesPath = value || 'templates';
						await this.plugin.saveSettings();
					});
			})
			.addButton(button => {
				button
					.setButtonText('打开文件夹')
					.onClick(() => {
						this.openResourceFolder(this.plugin.fileManager.getTemplatesPath());
					});
			});

		new Setting(containerEl)
			.setName('默认模板')
			.setDesc('创建新日记时默认选中的模板文件名')
			.addText(text => {
				text
					.setPlaceholder('daily-reflection.md')
					.setValue(this.plugin.settings.defaultTemplateFileName)
					.onChange(async (value) => {
						this.plugin.settings.defaultTemplateFileName = value;
						await this.plugin.saveSettings();
					});
			});

		// Template syntax help button
		new Setting(containerEl)
			.setName('模板语法文档')
			.setDesc('查看模板语法的完整说明')
			.addButton(button => {
				button
					.setButtonText('查看语法文档')
					.onClick(() => {
						new PreviewModal(this.app, '模板语法文档', TEMPLATE_SYNTAX_DOC).open();
					});
			});

		const listEl = containerEl.createDiv({ cls: 'ai-diary-resource-list' });
		listEl.createEl('h3', { text: '可用模板' });

		new Setting(listEl)
			.addButton(button => {
				button
					.setButtonText('+ 导入模板')
					.setCta()
					.onClick(() => {
						new InputModal(
							this.app,
							'新建模板',
							'输入模板文件名（如 daily-reflection.md）',
							'',
							async (fileName) => {
								if (!fileName) return;
								if (!fileName.endsWith('.md') && !fileName.endsWith('.txt')) {
									fileName = fileName + '.md';
								}
								new TextEditorModal(
									this.app,
									`编辑模板: ${fileName}`,
									this.getDefaultTemplateContent(),
									'在此输入模板内容...',
									async (content) => {
										// Validate first
										const result = validateTemplate(content);
										if (!result.valid) {
											const errorMsg = result.errors.map(e =>
												`第${e.line}行: ${e.message}`
											).join('\n');
											new Notice(`模板校验失败:\n${errorMsg}`, 10000);
											return;
										}
										await this.plugin.fileManager.writeTemplate(fileName, content);
										new Notice(`模板 "${fileName}" 已创建`);
										this.display();
									}
								).open();
							}
						).open();
					});
			});

		this.loadTemplateList(listEl);
	}

	private async loadTemplateList(containerEl: HTMLElement): Promise<void> {
		try {
			const templates = await this.plugin.fileManager.listTemplates();

			if (templates.length === 0) {
				containerEl.createEl('p', {
					text: '暂无模板文件。点击"导入模板"添加。',
					cls: 'ai-diary-empty-hint',
				});
				return;
			}

			for (const fileName of templates) {
				const itemEl = containerEl.createDiv({ cls: 'ai-diary-resource-item' });

				let validationStatus = '';
				let questionCount = 0;
				try {
					const content = await this.plugin.fileManager.readTemplate(fileName);
					const result = validateTemplate(content);
					validationStatus = result.valid ? '✓ 语法正确' : `✗ ${result.errors.length}个错误`;
					// Count questions
					const lines = content.split('\n');
					for (const line of lines) {
						if (line.includes('{{question:')) questionCount++;
					}
				} catch {
					validationStatus = '✗ 读取失败';
				}

				const infoEl = itemEl.createDiv({ cls: 'ai-diary-resource-info' });
				infoEl.createEl('span', {
					text: `${fileName} (${questionCount}问)`,
					cls: 'ai-diary-resource-name',
				});
				infoEl.createEl('span', {
					text: validationStatus,
					cls: `ai-diary-resource-desc ${validationStatus.startsWith('✓') ? 'ai-diary-valid' : 'ai-diary-invalid'}`,
				});

				const actionsEl = itemEl.createDiv({ cls: 'ai-diary-resource-actions' });

				// Preview
				const previewBtn = actionsEl.createEl('button', { text: '预览' });
				previewBtn.addEventListener('click', async () => {
					try {
						const content = await this.plugin.fileManager.readTemplate(fileName);
						new PreviewModal(this.app, `模板: ${fileName}`, content).open();
					} catch (e) {
						new Notice(`读取模板失败: ${e instanceof Error ? e.message : String(e)}`);
					}
				});

				// Delete
				const deleteBtn = actionsEl.createEl('button', { text: '删除', cls: 'mod-warning' });
				deleteBtn.addEventListener('click', () => {
					new ConfirmModal(
						this.app,
						'删除模板',
						`确定要删除模板 "${fileName}" 吗？`,
						async () => {
							await this.plugin.fileManager.deleteTemplate(fileName);
							new Notice(`模板 "${fileName}" 已删除`);
							this.display();
						}
					).open();
				});
			}
		} catch (e) {
			containerEl.createEl('p', {
				text: `加载模板列表失败: ${e instanceof Error ? e.message : String(e)}`,
				cls: 'ai-diary-error-hint',
			});
		}
	}

	// --- Style Settings ---

	private renderStyleSettings(containerEl: HTMLElement): void {
		containerEl.createEl('h2', { text: '文风管理' });

		new Setting(containerEl)
			.setName('文风文件夹')
			.setDesc('插件目录下的文风文件夹路径')
			.addText(text => {
				text
					.setPlaceholder('styles')
					.setValue(this.plugin.settings.stylesPath)
					.onChange(async (value) => {
						this.plugin.settings.stylesPath = value || 'styles';
						await this.plugin.saveSettings();
					});
			})
			.addButton(button => {
				button
					.setButtonText('打开文件夹')
					.onClick(() => {
						this.openResourceFolder(this.plugin.fileManager.getStylesPath());
					});
			});

		new Setting(containerEl)
			.setName('默认文风')
			.setDesc('创建新日记时默认选中的文风')
			.addText(text => {
				text
					.setPlaceholder('文风ID')
					.setValue(this.plugin.settings.defaultStyleId)
					.onChange(async (value) => {
						this.plugin.settings.defaultStyleId = value;
						await this.plugin.saveSettings();
					});
			});

		const listEl = containerEl.createDiv({ cls: 'ai-diary-resource-list' });
		listEl.createEl('h3', { text: '可用文风' });

		new Setting(listEl)
			.addButton(button => {
				button
					.setButtonText('+ 新建文风')
					.setCta()
					.onClick(() => {
						new InputModal(
							this.app,
							'新建文风',
							'输入文风名称（如 简洁克制风）',
							'',
							async (id) => {
								if (!id) return;
								new TextEditorModal(
									this.app,
									`编辑文风: ${id}`,
									'',
									'在此输入文风示例文本...',
									async (content) => {
										if (!content.trim()) {
											new Notice('文风内容不能为空');
											return;
										}
										await this.plugin.fileManager.writeStyle(id, content);
										new Notice(`文风 "${id}" 已创建`);
										this.display();
									}
								).open();
							}
						).open();
					});
			});

		this.loadStyleList(listEl);
	}

	private async loadStyleList(containerEl: HTMLElement): Promise<void> {
		try {
			const styles = await this.plugin.fileManager.listStyles();

			if (styles.length === 0) {
				containerEl.createEl('p', {
					text: '暂无文风文件。点击"新建文风"添加。',
					cls: 'ai-diary-empty-hint',
				});
				return;
			}

			for (const style of styles) {
				const itemEl = containerEl.createDiv({ cls: 'ai-diary-resource-item' });

				const isDefault = this.plugin.settings.defaultStyleId === style.id;

				const infoEl = itemEl.createDiv({ cls: 'ai-diary-resource-info' });
				infoEl.createEl('span', {
					text: `${style.id}${isDefault ? ' [默认]' : ''}`,
					cls: 'ai-diary-resource-name',
				});
				infoEl.createEl('span', {
					text: style.content.substring(0, 100) + '...',
					cls: 'ai-diary-resource-desc',
				});

				const actionsEl = itemEl.createDiv({ cls: 'ai-diary-resource-actions' });

				// Preview
				const previewBtn = actionsEl.createEl('button', { text: '预览' });
				previewBtn.addEventListener('click', () => {
					new PreviewModal(this.app, `文风: ${style.id}`, style.content).open();
				});

				// Set as default
				if (!isDefault) {
					const defaultBtn = actionsEl.createEl('button', { text: '设为默认' });
					defaultBtn.addEventListener('click', async () => {
						this.plugin.settings.defaultStyleId = style.id;
						await this.plugin.saveSettings();
						new Notice(`已将 "${style.id}" 设为默认文风`);
						this.display();
					});
				}

				// Delete
				const deleteBtn = actionsEl.createEl('button', { text: '删除', cls: 'mod-warning' });
				deleteBtn.addEventListener('click', () => {
					new ConfirmModal(
						this.app,
						'删除文风',
						`确定要删除文风 "${style.id}" 吗？`,
						async () => {
							await this.plugin.fileManager.deleteStyle(style.id);
							if (this.plugin.settings.defaultStyleId === style.id) {
								this.plugin.settings.defaultStyleId = '';
								await this.plugin.saveSettings();
							}
							new Notice(`文风 "${style.id}" 已删除`);
							this.display();
						}
					).open();
				});
			}
		} catch (e) {
			containerEl.createEl('p', {
				text: `加载文风列表失败: ${e instanceof Error ? e.message : String(e)}`,
				cls: 'ai-diary-error-hint',
			});
		}
	}

	// --- Helpers ---


	/** 从 SQLite 同步 API 配置到运行时 settings */
	private syncDBToSettings(): void {
		const providers = this.plugin.database.getAllProviders();
		if (providers.length > 0) {
			this.plugin.settings.aiProviders = providers;
		}
		const activeId = this.plugin.database.getActiveProviderId();
		if (activeId) {
			this.plugin.settings.activeAIProviderId = activeId;
		}
	}
	/** 在系统文件管理器中打开资源文件夹 */
	private async openResourceFolder(vaultRelativePath: string): Promise<void> {
		try {
			// 确保文件夹存在
			const exists = await this.app.vault.adapter.exists(vaultRelativePath);
			if (!exists) {
				await this.app.vault.adapter.mkdir(vaultRelativePath);
			}
			// 获取 vault 的绝对路径
			const basePath = (this.app.vault.adapter as unknown as { getBasePath(): string }).getBasePath();
			const fullPath = `${basePath}/${vaultRelativePath}`;
			// 使用 Electron shell 打开文件夹
			const electron = require('electron') as { shell?: { openPath: (path: string) => Promise<string> } };
			if (electron?.shell) {
				await electron.shell.openPath(fullPath);
			} else {
				new Notice('无法打开文件夹：Electron shell 不可用');
			}
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			new Notice(`打开文件夹失败: ${msg}`);
			console.error('Failed to open resource folder:', msg);
		}
	}
	private getDefaultMentorContent(id: string): string {
		return `# ${id}

## 角色身份
你是一位温暖、有洞察力的日记导师。

## 交互风格
- 用温和但引导性的语气提问
- 适时给予鼓励
- 避免评判

## 提问策略
- 先从简单问题开始，逐步深入
- 关注情感和感受
- 引导用户反思

## 阶段B评估标准
- 回答少于20字视为深度不足
- 仅描述事件但未涉及感受视为深度不足
- 使用模糊词汇（如"还行"、"一般"）视为深度不足

## 禁止行为
- 不评判用户的选择或感受
- 不给出未被要求的建议
- 不偏离日记主题
`;
	}

	private getDefaultTemplateContent(): string {
		return `#!name: 新模板
#!version: 1.0
#!author: 用户

# 示例日记模板
{{title:morning}} 晨间记录
{{question:mood}} 今天心情如何？
{{question:plan}} 今天计划做什么？

{{answer:mood,plan}}

{{title:evening}} 晚间回顾
{{question:best}} 今天最好的事情是什么？
{{question:learn}} 今天学到了什么？

{{answer:best,learn}}
`;
	}

	private applySettingsStyles(): void {
		const styleId = 'ai-diary-settings-styles';
		if (document.getElementById(styleId)) return;

		const styleEl = document.createElement('style');
		styleEl.id = styleId;
		styleEl.textContent = `
			.ai-diary-settings-nav {
				display: flex;
				gap: 4px;
				margin-bottom: 20px;
				border-bottom: 1px solid var(--background-modifier-border);
				padding-bottom: 8px;
			}
			.ai-diary-settings-tab {
				padding: 8px 16px;
				border: none;
				background: none;
				cursor: pointer;
				border-radius: 4px 4px 0 0;
				color: var(--text-muted);
				font-size: 0.95em;
			}
			.ai-diary-settings-tab.is-active {
				background: var(--background-secondary);
				color: var(--text-normal);
				font-weight: 600;
			}
			.ai-diary-settings-tab:hover {
				color: var(--text-normal);
			}
			.ai-diary-resource-list {
				margin-top: 16px;
			}
			.ai-diary-resource-item {
				display: flex;
				align-items: center;
				justify-content: space-between;
				padding: 10px 12px;
				border: 1px solid var(--background-modifier-border);
				border-radius: 6px;
				margin-bottom: 8px;
			}
			.ai-diary-resource-info {
				display: flex;
				flex-direction: column;
				gap: 4px;
				flex: 1;
				min-width: 0;
			}
			.ai-diary-resource-name {
				font-weight: 500;
			}
			.ai-diary-resource-desc {
				font-size: 0.85em;
				color: var(--text-muted);
				overflow: hidden;
				text-overflow: ellipsis;
				white-space: nowrap;
			}
			.ai-diary-resource-actions {
				display: flex;
				gap: 6px;
				flex-shrink: 0;
				margin-left: 12px;
			}
			.ai-diary-resource-actions button {
				font-size: 0.85em;
				padding: 4px 10px;
			}
			.ai-diary-empty-hint {
				color: var(--text-muted);
				font-style: italic;
				padding: 12px;
			}
			.ai-diary-error-hint {
				color: var(--text-error);
				padding: 12px;
			}
			.ai-diary-valid {
				color: var(--text-success, green);
			}
			.ai-diary-invalid {
				color: var(--text-error, red);
			}
			.ai-diary-provider-active-badge {
				font-size: 0.8em;
				color: var(--text-success, green);
				margin-left: 6px;
				font-weight: 600;
			}
			.ai-diary-provider-config-section {
				margin-top: 16px;
				padding-top: 16px;
				border-top: 1px solid var(--background-modifier-border);
			}
			.ai-diary-format-preview {
				padding: 4px 12px 12px;
			}
		`;
		document.head.appendChild(styleEl);
	}
}

// ─── Help Document Constants ─────────────────────────────────

const NAME_FORMAT_HELP = `日记名称格式说明

支持以下日期占位符：
  YYYY - 四位年份（如 2024）
  YY   - 两位年份（如 24）
  MM   - 两位月份（如 01-12）
  DD   - 两位日期（如 01-31）
  HH   - 两位小时（24小时制，如 00-23）
  mm   - 两位分钟（如 00-59）
  ss   - 两位秒数（如 00-59）

示例：
  YYYY-MM-DD-diary  → 2024-03-15-diary
  YYYY/MM/DD        → 2024/03/15
  YY年MM月DD日      → 24年03月15日
  YYYY-MM-DD-HHmm   → 2024-03-15-1430`;

const TEMPLATE_SYNTAX_DOC = `模板语法说明

=== 基础语法 ===
• 模板按行解析，每行最多包含一个 {{...}} 标记
• 行首 # 为注释行，不参与解析
• 不含标记的行为纯文本，原样保留

=== 标记格式 ===
标准格式：{{keyword:id}} 或 {{keyword:id1,id2,...}}
支持的关键字：title, question, answer

=== ID规则 ===
• 字符集：英文字母、数字、下划线
• 首字符必须是字母或下划线
• 长度：1-64个字符
• title 和 question 共享ID命名空间，不能重复
• 不能使用保留字 "undefined"

=== 元素类型 ===

1. Title（标题）
   格式：{{title:id}} 标题文本
   作用：定义章节，作为后续question的归属父级

2. Question（问题）
   格式：{{question:id}} 问题文本
   作用：AI导师提问的基本单元
   自动归属到向上查找的最近title

3. Answer（答案引用）
   格式：{{answer:id1,id2,...}}
   作用：在日记生成时替换为对应question的润色答案
   多ID时按顺序用分号拼接后提交AI润色

=== 元数据（可选）===
格式：#!key: value（如 #!name: 每日反思）

=== 示例 ===
#!name: 每日反思
#!version: 1.0

{{title:morning}} 晨间记录
{{question:mood}} 今天心情如何？
{{question:plan}} 今天计划做什么？

{{answer:mood,plan}}

{{title:evening}} 晚间回顾
{{question:best}} 今天最好的事情是什么？

{{answer:best}}`;
