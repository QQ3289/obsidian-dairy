import { App, Modal, Setting } from 'obsidian';

/**
 * Confirmation dialog — asks user to confirm a destructive action.
 */
export class ConfirmModal extends Modal {
	private confirmed = false;

	constructor(
		app: App,
		private title: string,
		private message: string,
		private onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl('h3', { text: this.title });
		contentEl.createEl('p', { text: this.message });

		const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });

		buttonContainer.createEl('button', { text: '取消', cls: 'mod-warning' })
			.addEventListener('click', () => this.close());

		buttonContainer.createEl('button', { text: '确认', cls: 'mod-cta' })
			.addEventListener('click', () => {
				this.confirmed = true;
				this.onConfirm();
				this.close();
			});
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
	}
}

/**
 * Text editor modal — for editing mentor/style content.
 */
export class TextEditorModal extends Modal {
	private textArea: HTMLTextAreaElement | null = null;

	constructor(
		app: App,
		private title: string,
		private initialContent: string,
		private placeholder: string,
		private onSave: (content: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('ai-diary-text-editor-modal');

		contentEl.createEl('h3', { text: this.title });

		this.textArea = contentEl.createEl('textarea', {
			cls: 'ai-diary-textarea',
			attr: {
				placeholder: this.placeholder,
				rows: '20',
			},
		});
		this.textArea.value = this.initialContent;
		this.textArea.style.width = '100%';
		this.textArea.style.minHeight = '400px';
		this.textArea.style.fontFamily = 'var(--font-monospace)';
		this.textArea.style.resize = 'vertical';

		const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });

		buttonContainer.createEl('button', { text: '取消' })
			.addEventListener('click', () => this.close());

		buttonContainer.createEl('button', { text: '保存', cls: 'mod-cta' })
			.addEventListener('click', () => {
				if (this.textArea) {
					this.onSave(this.textArea.value);
				}
				this.close();
			});
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
		this.textArea = null;
	}
}

/**
 * Input modal — for getting a single text input from user.
 */
export class InputModal extends Modal {
	private inputEl: HTMLInputElement | null = null;

	constructor(
		app: App,
		private title: string,
		private placeholder: string,
		private initialValue: string,
		private onSubmit: (value: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl('h3', { text: this.title });

		const inputContainer = contentEl.createDiv();
		this.inputEl = inputContainer.createEl('input', {
			type: 'text',
			attr: {
				placeholder: this.placeholder,
				value: this.initialValue,
			},
		});
		this.inputEl.style.width = '100%';
		this.inputEl.style.marginBottom = '1em';

		this.inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
			if (e.key === 'Enter' && this.inputEl) {
				this.onSubmit(this.inputEl.value.trim());
				this.close();
			}
		});

		const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });

		buttonContainer.createEl('button', { text: '取消' })
			.addEventListener('click', () => this.close());

		buttonContainer.createEl('button', { text: '确认', cls: 'mod-cta' })
			.addEventListener('click', () => {
				if (this.inputEl) {
					this.onSubmit(this.inputEl.value.trim());
				}
				this.close();
			});

		// Focus the input
		setTimeout(() => this.inputEl?.focus(), 50);
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
		this.inputEl = null;
	}
}

/**
 * Preview modal — for displaying read-only content.
 */
export class PreviewModal extends Modal {
	constructor(
		app: App,
		private title: string,
		private content: string,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('ai-diary-preview-modal');

		contentEl.createEl('h3', { text: this.title });

		const previewEl = contentEl.createDiv({ cls: 'ai-diary-preview-content' });
		previewEl.style.maxHeight = '500px';
		previewEl.style.overflow = 'auto';
		previewEl.style.padding = '1em';
		previewEl.style.border = '1px solid var(--background-modifier-border)';
		previewEl.style.borderRadius = '4px';
		previewEl.style.fontFamily = 'var(--font-monospace)';
		previewEl.style.fontSize = '0.9em';
		previewEl.style.whiteSpace = 'pre-wrap';
		previewEl.style.wordBreak = 'break-word';
		previewEl.innerText = this.content;

		const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });
		buttonContainer.createEl('button', { text: '关闭', cls: 'mod-cta' })
			.addEventListener('click', () => this.close());
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
	}
}

/**
 * Session setup modal — select mentor, template, style before starting diary.
 */
export interface SessionSetupResult {
	mentorId: string;
	templateFileName: string;
	styleId: string;
}

export class SessionSetupModal extends Modal {
	private result: SessionSetupResult;

	constructor(
		app: App,
		private mentors: Array<{ id: string; fileName: string }>,
		private templates: string[],
		private styles: Array<{ id: string; fileName: string }>,
		private defaults: { mentorId: string; templateFileName: string; styleId: string },
		private onStart: (result: SessionSetupResult) => void,
	) {
		super(app);
		this.result = { ...defaults };
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('ai-diary-setup-modal');

		contentEl.createEl('h2', { text: 'AI日记导师' });
		contentEl.createEl('p', { text: '选择导师、模板和文风后开始写日记', cls: 'setting-item-description' });

		// Mentor selection
		new Setting(contentEl)
			.setName('导师')
			.setDesc('选择一位AI导师引导你写日记')
			.addDropdown(dropdown => {
				if (this.mentors.length === 0) {
					dropdown.addOption('', '(无可用导师)');
				} else {
					for (const mentor of this.mentors) {
						dropdown.addOption(mentor.id, mentor.id);
					}
				}
				dropdown.setValue(this.result.mentorId);
				dropdown.onChange(value => { this.result.mentorId = value; });
			});

		// Template selection
		new Setting(contentEl)
			.setName('模板')
			.setDesc('选择日记模板')
			.addDropdown(dropdown => {
				if (this.templates.length === 0) {
					dropdown.addOption('', '(无可用模板)');
				} else {
					for (const tpl of this.templates) {
						dropdown.addOption(tpl, tpl);
					}
				}
				dropdown.setValue(this.result.templateFileName);
				dropdown.onChange(value => { this.result.templateFileName = value; });
			});

		// Style selection (optional)
		new Setting(contentEl)
			.setName('文风')
			.setDesc('选择写作文风（可选）')
			.addDropdown(dropdown => {
				dropdown.addOption('', '(不使用文风)');
				for (const style of this.styles) {
					dropdown.addOption(style.id, style.id);
				}
				dropdown.setValue(this.result.styleId);
				dropdown.onChange(value => { this.result.styleId = value; });
			});

		// Start button
		const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });

		buttonContainer.createEl('button', { text: '取消' })
			.addEventListener('click', () => this.close());

		buttonContainer.createEl('button', { text: '开始新日记', cls: 'mod-cta' })
			.addEventListener('click', () => {
				if (!this.result.mentorId || !this.result.templateFileName) {
					// Simple validation
					const missing: string[] = [];
					if (!this.result.mentorId) missing.push('导师');
					if (!this.result.templateFileName) missing.push('模板');
					const notice = contentEl.querySelector('.ai-diary-setup-error');
					if (notice) {
						notice.textContent = `请选择: ${missing.join(', ')}`;
					} else {
						const errorEl = contentEl.createEl('p', {
							text: `请选择: ${missing.join(', ')}`,
							cls: 'ai-diary-setup-error',
						});
						errorEl.style.color = 'var(--text-error)';
						errorEl.style.marginTop = '0.5em';
					}
					return;
				}
				this.onStart(this.result);
				this.close();
			});
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
	}
}
