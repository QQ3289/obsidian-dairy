import {
	ValidationResult,
	ValidationError,
	ValidationSeverity,
	TAG_PATTERN,
	TAG_PATTERN_GLOBAL,
	ID_PATTERN,
	VALID_KEYWORDS,
	VIRTUAL_TITLE_ID,
} from './types';

/**
 * 校验模板文件内容，返回校验结果。
 *
 * 10 项校验规则（参见 模板语法.md 第6节）：
 *  1. 单行单标记      — 一行至多一个 {{...}} 标记
 *  2. 标记格式合法性   — 标记必须符合 {{keyword:id}} 格式
 *  3. 关键字有效性     — keyword 必须在 {title, question, answer} 中
 *  4. ID格式合法性     — ID 必须匹配 ID_PATTERN
 *  5. ID非空性         — ID 不能为空字符串
 *  6. ID唯一性         — title 与 question 共享命名空间，不能重复
 *  7. 保留ID检查       — 用户不能使用 'undefined' 作为 ID
 *  8. answer引用存在性 — answer 引用的 ID 必须指向已存在的 question（非 title）
 *  9. answer内ID重复   — 单个 answer 标记内的 ID 列表不能有重复
 * 10. 注释标记混用     — 注释行中包含 {{...}} 模式（警告，非阻断）
 */
export function validateTemplate(content: string): ValidationResult {
	const lines = content.split(/\r?\n/);
	const errors: ValidationError[] = [];
	const warnings: ValidationError[] = [];

	// 第一轮：收集所有 title 和 question 的 ID 及其位置
	// 用于规则 6（唯一性）和规则 8（answer引用存在性）
	const idRegistry = new Map<string, { line: number; type: 'title' | 'question' }>();
	const questionIds = new Set<string>();
	const titleIds = new Set<string>();

	function addError(
		severity: ValidationSeverity,
		message: string,
		line: number,
		lineContent: string,
		suggestion: string
	): void {
		const entry: ValidationError = { severity, message, line, content: lineContent, suggestion };
		if (severity === 'error') {
			errors.push(entry);
		} else {
			warnings.push(entry);
		}
	}

	// --- 第一轮扫描：收集 ID，执行即时校验 ---
	for (let i = 0; i < lines.length; i++) {
		const lineText = lines[i];
		if (lineText === undefined) continue;
		const lineNumber = i + 1;

		// 注释行处理
		if (lineText.startsWith('#') && !lineText.startsWith('#!')) {
			// 规则 10：注释标记混用
			const tagMatches = lineText.match(TAG_PATTERN_GLOBAL);
			if (tagMatches && tagMatches.length > 0) {
				addError(
					'warning',
					'注释行中包含疑似模板标记',
					lineNumber,
					lineText,
					'如果此行确实是注释，请移除 {{...}} 标记；如果需要作为模板元素，请移除行首的 # 号'
				);
			}
			continue;
		}

		// 元数据行跳过
		if (lineText.startsWith('#!')) {
			continue;
		}

		// 查找所有 {{...}} 标记
		const allTags = lineText.match(TAG_PATTERN_GLOBAL);
		if (!allTags || allTags.length === 0) {
			// 纯文本行，无需校验
			continue;
		}

		// 规则 1：单行单标记
		if (allTags.length > 1) {
			addError(
				'error',
				`一行中包含了 ${allTags.length} 个标记，每行至多允许一个 {{...}} 标记`,
				lineNumber,
				lineText,
				'请将多个标记拆分到不同行，每行只保留一个 {{...}} 标记'
			);
			continue; // 跳过后续校验，因为无法确定哪个标记有效
		}

		// 此时只有一个 {{...}} 标记
		const rawTag = allTags[0];
		if (rawTag === undefined) continue;

		// 规则 2：标记格式合法性 — 用 TAG_PATTERN 精确匹配
		const tagMatch = TAG_PATTERN.exec(lineText);
		if (!tagMatch) {
			addError(
				'error',
				`标记格式不合法：${rawTag}`,
				lineNumber,
				lineText,
				'标记格式应为 {{keyword:id}}，其中 keyword 为 title、question 或 answer，id 符合命名规范'
			);
			continue;
		}

		const keyword = tagMatch[1];
		const idContent = tagMatch[2];
		if (keyword === undefined || idContent === undefined) continue;

		// 规则 3：关键字有效性
		// TAG_PATTERN 已限制了 keyword 只能是 title|question|answer，
		// 但如果 rawTag 与 TAG_PATTERN 匹配了，关键字一定有效。
		// 不过为了安全和完整性，仍然检查：
		if (!(VALID_KEYWORDS as readonly string[]).includes(keyword)) {
			addError(
				'error',
				`无效的关键字：${keyword}`,
				lineNumber,
				lineText,
				`关键字必须是 title、question 或 answer 之一`
			);
			continue;
		}

		if (keyword === 'title' || keyword === 'question') {
			const id = idContent.trim();

			// 规则 5：ID非空性
			if (id === '') {
				addError(
					'error',
					`${keyword} 的 ID 不能为空`,
					lineNumber,
					lineText,
					'请为该标记提供一个有效的 ID，例如 {{' + keyword + ':my_id}}'
				);
				continue;
			}

			// 规则 4：ID格式合法性
			if (!ID_PATTERN.test(id)) {
				addError(
					'error',
					`ID 格式不合法：${id}`,
					lineNumber,
					lineText,
					'ID 必须以字母或下划线开头，仅包含字母、数字和下划线，长度 1-64 个字符'
				);
				continue;
			}

			// 规则 7：保留ID检查
			if (id === VIRTUAL_TITLE_ID) {
				addError(
					'error',
					`"${VIRTUAL_TITLE_ID}" 为系统保留 ID，不可使用`,
					lineNumber,
					lineText,
					`请更换为其他 ID，"${VIRTUAL_TITLE_ID}" 被系统用于表示未分类标题`
				);
				continue;
			}

			// 规则 6：ID唯一性
			const existing = idRegistry.get(id);
			if (existing) {
				addError(
					'error',
					`ID 重复定义：${id}`,
					lineNumber,
					lineText,
					`该 ID 已在第 ${existing.line} 行的 ${existing.type} 中使用，请更换为其他 ID`
				);
				continue;
			}

			// 注册 ID
			idRegistry.set(id, { line: lineNumber, type: keyword });
			if (keyword === 'question') {
				questionIds.add(id);
			} else {
				titleIds.add(id);
			}
		} else if (keyword === 'answer') {
			const rawIds = idContent.split(',').map(s => s.trim());

			// 规则 5：answer ID 非空性（单个 ID 为空）
			for (const id of rawIds) {
				if (id === '') {
					addError(
						'error',
						'answer 标记中的引用 ID 不能为空',
						lineNumber,
						lineText,
						'请检查逗号分隔的 ID 列表，确保每个 ID 都非空'
					);
				}
			}

			// 规则 4：answer 中每个 ID 的格式合法性
			for (const id of rawIds) {
				if (id !== '' && !ID_PATTERN.test(id)) {
					addError(
						'error',
						`answer 引用的 ID 格式不合法：${id}`,
						lineNumber,
						lineText,
						'ID 必须以字母或下划线开头，仅包含字母、数字和下划线，长度 1-64 个字符'
					);
				}
			}

			// 规则 7：answer 中的保留 ID 检查
			for (const id of rawIds) {
				if (id === VIRTUAL_TITLE_ID) {
					addError(
						'error',
						`answer 引用了系统保留 ID："${VIRTUAL_TITLE_ID}"`,
						lineNumber,
						lineText,
						`"${VIRTUAL_TITLE_ID}" 为系统保留字，不可作为引用目标`
					);
				}
			}

			// 规则 9：answer内ID重复
			const seen = new Set<string>();
			for (const id of rawIds) {
				if (id === '') continue;
				if (seen.has(id)) {
					addError(
						'error',
						`answer 标记内 ID 重复：${id}`,
						lineNumber,
						lineText,
						`请移除重复的 ID "${id}"，同一 answer 标记内每个 ID 只能出现一次`
					);
				}
				seen.add(id);
			}
		}
	}

	// --- 第二轮扫描：answer 引用存在性（规则 8） ---
	// 需要在所有 ID 注册完成后再检查
	for (let i = 0; i < lines.length; i++) {
		const lineText = lines[i];
		if (lineText === undefined) continue;
		const lineNumber = i + 1;

		// 跳过注释和元数据行
		if (lineText.startsWith('#')) continue;

		const tagMatch = TAG_PATTERN.exec(lineText);
		if (!tagMatch) continue;

		const keyword = tagMatch[1];
		const idContent = tagMatch[2];
		if (keyword !== 'answer' || idContent === undefined) continue;

		// 确保该行没有多标记（已在规则1中标记为错误）
		const allTags = lineText.match(TAG_PATTERN_GLOBAL);
		if (allTags && allTags.length > 1) continue;

		const ids = idContent.split(',').map(s => s.trim()).filter(Boolean);

		for (const id of ids) {
			// 规则 8：answer 引用必须指向已存在的 question（不能是 title）
			if (!questionIds.has(id)) {
				if (titleIds.has(id)) {
					addError(
						'error',
						`answer 引用了 title 的 ID：${id}`,
						lineNumber,
						lineText,
						`answer 只能引用 question 的 ID，"${id}" 是一个 title ID，请改为引用对应的 question ID`
					);
				} else {
					addError(
						'error',
						`answer 引用了不存在的 ID：${id}`,
						lineNumber,
						lineText,
						`未找到 ID 为 "${id}" 的 question，请检查拼写或先定义对应的 question`
					);
				}
			}
		}
	}

	return {
		valid: errors.length === 0,
		errors,
		warnings,
	};
}
