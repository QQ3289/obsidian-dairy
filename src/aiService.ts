import { requestUrl } from 'obsidian';
import { AIProviderConfig } from './types';

export class AIService {
	constructor(private config: AIProviderConfig) {}

	/** Update configuration */
	updateConfig(config: AIProviderConfig): void {
		this.config = config;
	}

	/** Send a chat completion request (non-streaming) */
	async chatCompletion(
		systemPrompt: string,
		messages: Array<{ role: string; content: string }>
	): Promise<string> {
		if (this.config.provider === 'anthropic') {
			return this.callAnthropic(systemPrompt, messages);
		}
		return this.callOpenAICompatible(systemPrompt, messages);
	}

	/** Test API connection */
	async testConnection(): Promise<{ success: boolean; error?: string }> {
		try {
			const response = await this.chatCompletion(
				'You are a test assistant.',
				[{ role: 'user', content: 'Reply with "ok".' }]
			);
			if (response && response.length > 0) {
				return { success: true };
			}
			return { success: false, error: '收到空响应' };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			return { success: false, error: message };
		}
	}

	/** Call OpenAI-compatible API (openai / custom providers) */
	private async callOpenAICompatible(
		systemPrompt: string,
		messages: Array<{ role: string; content: string }>
	): Promise<string> {
		const endpoint = this.config.endpoint.replace(/\/+$/, '');
		const url = `${endpoint}/chat/completions`;

		const body = {
			model: this.config.model,
			messages: [
				{ role: 'system', content: systemPrompt },
				...messages,
			],
			temperature: this.config.temperature,
			max_tokens: this.config.maxTokens,
		};

		try {
			const response = await requestUrl({
				url,
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': `Bearer ${this.config.apiKey}`,
				},
				body: JSON.stringify(body),
			});

			const content = response.json?.choices?.[0]?.message?.content;
			if (typeof content !== 'string') {
				throw new Error('API响应格式异常：未找到有效的回复内容');
			}
			return content;
		} catch (err) {
			throw this.wrapError(err, url);
		}
	}

	/** Call Anthropic Messages API */
	private async callAnthropic(
		systemPrompt: string,
		messages: Array<{ role: string; content: string }>
	): Promise<string> {
		const endpoint = this.config.endpoint.replace(/\/+$/, '');
		const url = `${endpoint}/v1/messages`;

		const body = {
			model: this.config.model,
			system: systemPrompt,
			messages,
			max_tokens: this.config.maxTokens,
		};

		try {
			const response = await requestUrl({
				url,
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'x-api-key': this.config.apiKey,
					'anthropic-version': '2023-06-01',
				},
				body: JSON.stringify(body),
			});

			const text = response.json?.content?.[0]?.text;
			if (typeof text !== 'string') {
				throw new Error('API响应格式异常：未找到有效的回复内容');
			}
			return text;
		} catch (err) {
			throw this.wrapError(err, url);
		}
	}

	/** Wrap errors with meaningful messages including status code if available */
	private wrapError(err: unknown, url: string): Error {
		if (err instanceof Error) {
			// requestUrl throws errors with status property on HTTP failures
			const statusCode = (err as Error & { status?: number }).status;
			if (statusCode) {
				return new Error(
					`AI请求失败 [HTTP ${statusCode}]：${err.message}（${url}）`
				);
			}
			return new Error(`AI请求失败：${err.message}（${url}）`);
		}
		return new Error(`AI请求失败：${String(err)}（${url}）`);
	}
}
