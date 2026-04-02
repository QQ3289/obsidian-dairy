import { AIService } from './aiService';
import {
	ParsedTemplate,
	SessionState,
	TemplateQuestion,
	ChatMessage,
	UNANSWERED_PLACEHOLDER,
} from './types';

export class SessionEngine {
	private session!: SessionState;

	constructor(
		private aiService: AIService,
		private mentorContent: string,
		private styleContent: string | null,
	) {}

	/** Create a new session from a parsed template */
	createSession(
		template: ParsedTemplate,
		mentorId: string,
		templateFileName: string,
		styleId?: string,
	): SessionState {
		const now = Date.now();
		this.session = {
			id: now.toString(36) + Math.random().toString(36).substr(2),
			phase: 'phaseA',
			mentorId,
			templateFileName,
			styleId,
			template,
			answers: {},
			messages: [],
			currentQuestionIndex: 0,
			deepDiveQuestionIds: [],
			currentDeepDiveIndex: 0,
			generatedDiary: '',
			createdAt: now,
			updatedAt: now,
		};
		return this.session;
	}

	/** Get the current question in phase A */
	getCurrentQuestion(): TemplateQuestion | null {
		if (!this.session?.template) return null;
		const questions = this.session.template.questions;
		if (this.session.currentQuestionIndex >= questions.length) return null;
		return questions[this.session.currentQuestionIndex] ?? null;
	}

	/** Submit an answer for the current question in phase A */
	async submitAnswer(
		answer: string,
	): Promise<{ nextQuestion: TemplateQuestion | null; phaseComplete: boolean }> {
		const question = this.getCurrentQuestion();
		if (!question) {
			return { nextQuestion: null, phaseComplete: true };
		}

		this.session.answers[question.id] = answer;
		this.addMessage('user', answer);
		this.session.currentQuestionIndex++;
		this.session.updatedAt = Date.now();

		const next = this.getCurrentQuestion();
		const phaseComplete = next === null;
		if (phaseComplete) {
			this.session.phase = 'phaseB';
		}
		return { nextQuestion: next, phaseComplete };
	}

	/** Skip the current question in phase A */
	skipQuestion(): {
		nextQuestion: TemplateQuestion | null;
		phaseComplete: boolean;
	} {
		const question = this.getCurrentQuestion();
		if (!question) {
			return { nextQuestion: null, phaseComplete: true };
		}

		// Mark as unanswered — do NOT store anything (leave absent from answers)
		this.session.currentQuestionIndex++;
		this.session.updatedAt = Date.now();

		const next = this.getCurrentQuestion();
		const phaseComplete = next === null;
		if (phaseComplete) {
			this.session.phase = 'phaseB';
		}
		return { nextQuestion: next, phaseComplete };
	}

	/** Start phase B: AI evaluates answers and generates follow-up questions */
	async startPhaseB(): Promise<{
		deepDiveQuestions: string[];
		firstQuestion: string | null;
	}> {
		this.session.phase = 'phaseB';
		this.session.updatedAt = Date.now();

		// Build summary of all answers for AI evaluation
		const answeredSummary = this.buildAnswerSummary();

		// Ask AI to evaluate which answers need deeper follow-up
		const evaluationPrompt = `以下是用户对日记问题的所有回答。请评估哪些回答深度不足、过于简短或缺乏细节，需要进一步追问。
返回一个JSON数组，包含需要追问的问题ID。只返回JSON数组，不要添加其他文字。

示例返回格式：["mood", "plan"]

用户回答：
${answeredSummary}`;

		try {
			const evalResponse = await this.aiService.chatCompletion(
				this.mentorContent,
				[{ role: 'user', content: evaluationPrompt }],
			);

			// Parse the JSON array of question IDs from AI response
			const questionIds = this.parseQuestionIds(evalResponse);
			this.session.deepDiveQuestionIds = questionIds;
			this.session.currentDeepDiveIndex = 0;

			if (questionIds.length === 0) {
				this.session.phase = 'phaseC';
				return { deepDiveQuestions: [], firstQuestion: null };
			}

		// Generate the first follow-up question
		const firstId = questionIds[0];
		if (!firstId) {
			this.session.phase = 'phaseC';
			return { deepDiveQuestions: [], firstQuestion: null };
		}
		const firstFollowUp = await this.generateFollowUpQuestion(
			firstId,
		);
			this.addMessage('mentor', firstFollowUp);

			return {
				deepDiveQuestions: questionIds,
				firstQuestion: firstFollowUp,
			};
		} catch (err) {
			// On AI failure, skip phase B entirely
			this.session.deepDiveQuestionIds = [];
			this.session.phase = 'phaseC';
			return { deepDiveQuestions: [], firstQuestion: null };
		}
	}

	/** Submit an answer to a deep-dive follow-up question in phase B */
	async submitDeepDiveAnswer(
		answer: string,
	): Promise<{ nextQuestion: string | null; phaseComplete: boolean }> {
		const questionIds = this.session.deepDiveQuestionIds;
		const currentIdx = this.session.currentDeepDiveIndex;

		if (currentIdx >= questionIds.length) {
			return { nextQuestion: null, phaseComplete: true };
		}

		const currentId = questionIds[currentIdx];
		if (!currentId) {
			return { nextQuestion: null, phaseComplete: true };
		}
		// Append the follow-up answer to the original answer
		const existing = this.session.answers[currentId] ?? '';
		this.session.answers[currentId] = existing
			? `${existing}\n${answer}`
			: answer;
		this.addMessage('user', answer);

		this.session.currentDeepDiveIndex++;
		this.session.updatedAt = Date.now();

		const nextIdx = this.session.currentDeepDiveIndex;
		if (nextIdx >= questionIds.length) {
			this.session.phase = 'phaseC';
			return { nextQuestion: null, phaseComplete: true };
		}

		// Generate the next follow-up question
		const nextId = questionIds[nextIdx];
		if (!nextId) {
			this.session.phase = 'phaseC';
			return { nextQuestion: null, phaseComplete: true };
		}
		try {
			const nextFollowUp = await this.generateFollowUpQuestion(
				nextId,
			);
			this.addMessage('mentor', nextFollowUp);
			return { nextQuestion: nextFollowUp, phaseComplete: false };
		} catch {
			// On AI failure, skip remaining deep-dives
			this.session.phase = 'phaseC';
			return { nextQuestion: null, phaseComplete: true };
		}
	}

	/** Generate the final diary (Phase C) */
	async generateDiary(): Promise<string> {
		this.session.phase = 'phaseC';
		this.session.updatedAt = Date.now();

		if (!this.session.template) {
			throw new Error('会话中没有模板数据');
		}

		const lines: string[] = [];

		for (const element of this.session.template.elements) {
			switch (element.type) {
				case 'text':
					lines.push(element.raw);
					break;

				case 'comment':
				case 'metadata':
					// Skip comments and metadata
					break;

				case 'title':
					lines.push(element.text);
					break;

				case 'question':
					lines.push(element.text);
					break;

				case 'answer': {
					const rendered = await this.renderAnswer(element.ids ?? []);
					lines.push(rendered);
					break;
				}
			}
		}

		const diary = lines.join('\n');
		this.session.generatedDiary = diary;
		this.session.phase = 'completed';
		this.session.updatedAt = Date.now();
		return diary;
	}

	/** Get the current session state */
	getSession(): SessionState {
		return this.session;
	}

	/** Add a message to the session chat history */
	addMessage(role: 'mentor' | 'user' | 'system', content: string): void {
		const message: ChatMessage = {
			role,
			content,
			timestamp: Date.now(),
		};
		this.session.messages.push(message);
		this.session.updatedAt = Date.now();
	}

	// ─── Private Helpers ────────────────────────────────────────

	/** Build a summary of all answers for AI evaluation */
	private buildAnswerSummary(): string {
		if (!this.session.template) return '';

		return this.session.template.questions
			.map((q) => {
				const answer = this.session.answers[q.id];
				const displayAnswer =
					answer && answer.trim().length > 0
						? answer
						: UNANSWERED_PLACEHOLDER;
				return `问题ID: ${q.id}\n问题: ${q.text}\n回答: ${displayAnswer}`;
			})
			.join('\n\n');
	}

	/** Parse question IDs from AI evaluation response */
	private parseQuestionIds(response: string): string[] {
		try {
			// Try to extract JSON array from the response
			const jsonMatch = response.match(/\[[\s\S]*?\]/);
			if (!jsonMatch) return [];

			const parsed: unknown = JSON.parse(jsonMatch[0]);
			if (!Array.isArray(parsed)) return [];

			// Filter to only valid question IDs that exist in the template
			const validIds = new Set(
				this.session.template?.questions.map((q) => q.id) ?? [],
			);
			return parsed.filter(
				(id): id is string =>
					typeof id === 'string' && validIds.has(id),
			);
		} catch {
			return [];
		}
	}

	/** Generate a follow-up question for a specific question ID */
	private async generateFollowUpQuestion(
		questionId: string,
	): Promise<string> {
		const question = this.session.template?.questionMap.get(questionId);
		if (!question) return '';

		const currentAnswer = this.session.answers[questionId] ?? '';

		const prompt = `用户对以下问题的回答深度不足，请针对性地生成一个追问，帮助用户更深入地思考和表达。

原问题：${question.text}
用户回答：${currentAnswer || UNANSWERED_PLACEHOLDER}

请直接输出追问内容，不要添加额外说明。`;

		return this.aiService.chatCompletion(this.mentorContent, [
			{ role: 'user', content: prompt },
		]);
	}

	/** Render an answer element by collecting and polishing referenced answers */
	private async renderAnswer(ids: string[]): Promise<string> {
		if (ids.length === 0) return UNANSWERED_PLACEHOLDER;

		// Collect answers for all referenced IDs
		const collectedAnswers = ids.map((id) => {
			const answer = this.session.answers[id];
			return answer && answer.trim().length > 0
				? answer
				: UNANSWERED_PLACEHOLDER;
		});

		// If ALL answers are unanswered, return placeholder directly
		const allUnanswered = collectedAnswers.every(
			(a) => a === UNANSWERED_PLACEHOLDER,
		);
		if (allUnanswered) {
			return UNANSWERED_PLACEHOLDER;
		}

		const joinedAnswers = collectedAnswers.join('；');

		// Build polish prompt
		let polishPrompt = `基于以下用户回答（以分号分隔），整合为一段流畅、语义连贯、内容完整的日记文本。要求：
1. 去除分隔符，不保留分号
2. 不删减任何信息内容
3. 确保语句通顺，逻辑自然
4. 直接输出润色后的段落，不添加额外说明`;

		if (this.styleContent) {
			const styleSample = this.styleContent.substring(0, 500);
			polishPrompt += `\n5. 模仿以下文风示例的表达方式：${styleSample}`;
		}

		polishPrompt += `\n\n用户回答：${joinedAnswers}`;

		try {
			return await this.aiService.chatCompletion(
				this.mentorContent,
				[{ role: 'user', content: polishPrompt }],
			);
		} catch {
			// On polish failure, return raw joined text
			return joinedAnswers;
		}
	}
}
