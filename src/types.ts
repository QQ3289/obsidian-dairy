// ============================================================
// Core Type Definitions for AI Diary Mentor Plugin
// ============================================================

// --- Template Types ---

/** Raw element parsed from a template line */
export type TemplateElementType = 'title' | 'question' | 'answer' | 'text' | 'comment' | 'metadata';

/** A single parsed element from a template line */
export interface TemplateElement {
	type: TemplateElementType;
	/** Original line number (1-indexed) */
	line: number;
	/** Raw line text */
	raw: string;
	/** The ID(s) extracted from the tag, if any */
	id?: string;
	/** For answer elements, the list of referenced IDs */
	ids?: string[];
	/** Text content after the tag is removed */
	text: string;
}

/** A question element with its parent title info */
export interface TemplateQuestion {
	id: string;
	text: string;
	/** Parent title ID ('undefined' for uncategorized) */
	titleId: string;
	/** Parent title display text */
	titleText: string;
	/** 1-based index within its parent title */
	index: number;
	/** Total questions under its parent title */
	total: number;
	line: number;
}

/** Template metadata from #! lines */
export interface TemplateMetadata {
	name?: string;
	version?: string;
	author?: string;
	[key: string]: string | undefined;
}

/** A fully parsed template */
export interface ParsedTemplate {
	metadata: TemplateMetadata;
	elements: TemplateElement[];
	questions: TemplateQuestion[];
	/** Map from question ID to TemplateQuestion */
	questionMap: Map<string, TemplateQuestion>;
	/** Map from title ID to title text */
	titleMap: Map<string, string>;
}

// --- Validation Types ---

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationError {
	severity: ValidationSeverity;
	message: string;
	line: number;
	content: string;
	suggestion: string;
}

export interface ValidationResult {
	valid: boolean;
	errors: ValidationError[];
	warnings: ValidationError[];
}

// --- Mentor Types ---

export interface MentorInfo {
	/** File name without extension, used as ID */
	id: string;
	/** Full file name */
	fileName: string;
	/** File content (system prompt) */
	content: string;
}

// --- Style Types ---

export interface StyleInfo {
	/** File name without extension, used as ID */
	id: string;
	/** Full file name */
	fileName: string;
	/** File content (example text) */
	content: string;
}

// --- Session / Conversation Types ---

export type SessionPhase = 'setup' | 'phaseA' | 'phaseB' | 'phaseC' | 'completed';

export interface ChatMessage {
	role: 'mentor' | 'user' | 'system';
	content: string;
	timestamp: number;
}

export interface SessionState {
	/** Unique session ID */
	id: string;
	/** Current phase */
	phase: SessionPhase;
	/** Selected mentor ID */
	mentorId: string;
	/** Selected template file name */
	templateFileName: string;
	/** Selected style ID (optional) */
	styleId?: string;
	/** Parsed template */
	template: ParsedTemplate | null;
	/** User answers keyed by question ID */
	answers: Record<string, string>;
	/** Chat message history */
	messages: ChatMessage[];
	/** Current question index in phase A */
	currentQuestionIndex: number;
	/** Questions that need deeper follow-up in phase B */
	deepDiveQuestionIds: string[];
	/** Current deep-dive question index in phase B */
	currentDeepDiveIndex: number;
	/** Generated diary content */
	generatedDiary: string;
	/** Created timestamp */
	createdAt: number;
	/** Last updated timestamp */
	updatedAt: number;
}

// --- Settings Types ---

export type AIProvider = 'openai' | 'anthropic' | 'custom';

export interface AIProviderConfig {
	/** Unique identifier for this provider config */
	id: string;
	/** Display name (e.g., 'My OpenAI', 'Claude Pro') */
	name: string;
	provider: AIProvider;
	apiKey: string;
	endpoint: string;
	model: string;
	temperature: number;
	maxTokens: number;
}

export interface PluginSettings {
	/** Path to templates folder (relative to plugin dir) */
	templatesPath: string;
	/** Path to mentors folder (relative to plugin dir) */
	mentorsPath: string;
	/** Path to styles folder (relative to plugin dir) */
	stylesPath: string;
	/** AI provider configurations (multiple providers) */
	aiProviders: AIProviderConfig[];
	/** Active AI provider ID */
	activeAIProviderId: string;
	/** Default style ID */
	defaultStyleId: string;
	/** Default mentor ID */
	defaultMentorId: string;
	/** Default template file name */
	defaultTemplateFileName: string;
	/** Diary save location in vault */
	diarySavePath: string;
	/** Diary file name format (supports date placeholders) */
	diaryNameFormat: string;
}

export const DEFAULT_AI_PROVIDER: AIProviderConfig = {
	id: 'default-openai',
	name: 'OpenAI',
	provider: 'openai',
	apiKey: '',
	endpoint: 'https://api.openai.com/v1',
	model: 'gpt-4o-mini',
	temperature: 0.7,
	maxTokens: 4096,
};

export const DEFAULT_SETTINGS: PluginSettings = {
	templatesPath: 'templates',
	mentorsPath: 'mentors',
	stylesPath: 'styles',
	aiProviders: [{ ...DEFAULT_AI_PROVIDER }],
	activeAIProviderId: 'default-openai',
	defaultStyleId: '',
	defaultMentorId: '',
	defaultTemplateFileName: '',
	diarySavePath: 'diary',
	diaryNameFormat: 'YYYY-MM-DD-diary',
};

// --- Constants ---

export const PLUGIN_ID = 'ai-diary-mentor';
export const VIEW_TYPE_CHAT = 'ai-diary-mentor-chat';
export const VIRTUAL_TITLE_ID = 'undefined';
export const VIRTUAL_TITLE_TEXT = '未分类';
export const UNANSWERED_PLACEHOLDER = '[未回答]';

/** Valid tag keywords */
export const VALID_KEYWORDS = ['title', 'question', 'answer'] as const;

/** ID pattern: starts with letter or underscore, followed by letters/digits/underscores, 1-64 chars */
export const ID_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

/** Tag pattern: {{keyword:id}} or {{keyword:id1,id2,...}} */
export const TAG_PATTERN = /\{\{(title|question|answer):([^}]+)\}\}/;

/** Full tag pattern for finding all tags in a line */
export const TAG_PATTERN_GLOBAL = /\{\{[^}]*\}\}/g;

/** Metadata line pattern: #!key: value */
export const METADATA_PATTERN = /^#!(\w+):\s*(.*)$/;
