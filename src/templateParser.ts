import {
	ParsedTemplate,
	TemplateElement,
	TemplateElementType,
	TemplateQuestion,
	TemplateMetadata,
	TAG_PATTERN,
	METADATA_PATTERN,
	VIRTUAL_TITLE_ID,
	VIRTUAL_TITLE_TEXT,
} from './types';

/**
 * 解析模板文件内容，返回结构化的 ParsedTemplate。
 *
 * 解析规则（参见 模板语法.md）：
 * - 以 # 开头（非 #!）的行为注释，跳过
 * - 以 #! 开头的行为元数据
 * - 含 {{title:id}} 的行为标题元素
 * - 含 {{question:id}} 的行为问题元素
 * - 含 {{answer:id1,id2,...}} 的行为答案引用元素
 * - 其余为纯文本
 */
export function parseTemplate(content: string): ParsedTemplate {
	const lines = content.split(/\r?\n/);

	const metadata: TemplateMetadata = {};
	const elements: TemplateElement[] = [];
	const questions: TemplateQuestion[] = [];
	const questionMap = new Map<string, TemplateQuestion>();
	const titleMap = new Map<string, string>();

	// 当前标题上下文（用于问题归属）
	let currentTitleId = VIRTUAL_TITLE_ID;
	let currentTitleText = VIRTUAL_TITLE_TEXT;
	let hasUncategorizedQuestions = false;

	// 每个标题下的问题计数
	const titleQuestionCounts = new Map<string, number>();

	for (let i = 0; i < lines.length; i++) {
		const lineText = lines[i];
		if (lineText === undefined) continue;
		const lineNumber = i + 1;

		// 元数据行：以 #! 开头（必须先于注释判断）
		if (lineText.startsWith('#!')) {
			const match = METADATA_PATTERN.exec(lineText);
			if (match) {
				const key = match[1];
				const value = match[2];
				if (key !== undefined && value !== undefined) {
					metadata[key] = value.trim();
				}
			}
			elements.push({
				type: 'metadata',
				line: lineNumber,
				raw: lineText,
				text: lineText,
			});
			continue;
		}

		// 注释行：以 # 开头
		if (lineText.startsWith('#')) {
			elements.push({
				type: 'comment',
				line: lineNumber,
				raw: lineText,
				text: lineText,
			});
			continue;
		}

		// 检测标记
		const tagMatch = TAG_PATTERN.exec(lineText);
		if (!tagMatch) {
			// 纯文本行
			elements.push({
				type: 'text',
				line: lineNumber,
				raw: lineText,
				text: lineText,
			});
			continue;
		}

		const fullTag = tagMatch[0];
		const keyword = tagMatch[1] as TemplateElementType;
		const idContent = tagMatch[2] ?? '';
		const textWithoutTag = lineText.replace(fullTag, '');

		if (keyword === 'title') {
			const id = idContent.trim();
			currentTitleId = id;
			currentTitleText = textWithoutTag;
			titleMap.set(id, textWithoutTag);
			if (!titleQuestionCounts.has(id)) {
				titleQuestionCounts.set(id, 0);
			}
			elements.push({
				type: 'title',
				line: lineNumber,
				raw: lineText,
				id,
				text: textWithoutTag,
			});
		} else if (keyword === 'question') {
			const id = idContent.trim();

			// 若问题出现在任何 title 之前，标记需要虚拟标题
			if (currentTitleId === VIRTUAL_TITLE_ID) {
				hasUncategorizedQuestions = true;
			}

			const count = (titleQuestionCounts.get(currentTitleId) ?? 0) + 1;
			titleQuestionCounts.set(currentTitleId, count);

			const question: TemplateQuestion = {
				id,
				text: textWithoutTag,
				titleId: currentTitleId,
				titleText: currentTitleText,
				index: count,
				total: 0, // 第二轮更新
				line: lineNumber,
			};
			questions.push(question);
			questionMap.set(id, question);

			elements.push({
				type: 'question',
				line: lineNumber,
				raw: lineText,
				id,
				text: textWithoutTag,
			});
		} else if (keyword === 'answer') {
			const ids = idContent.split(',').map(s => s.trim()).filter(Boolean);
			elements.push({
				type: 'answer',
				line: lineNumber,
				raw: lineText,
				ids,
				text: textWithoutTag,
			});
		}
	}

	// 仅在有未分类问题时添加虚拟标题
	if (hasUncategorizedQuestions) {
		titleMap.set(VIRTUAL_TITLE_ID, VIRTUAL_TITLE_TEXT);
	}

	// 第二轮：为每个问题填充其所属标题下的总问题数
	for (const q of questions) {
		q.total = titleQuestionCounts.get(q.titleId) ?? 0;
	}

	return {
		metadata,
		elements,
		questions,
		questionMap,
		titleMap,
	};
}
