import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
// @ts-ignore esbuild binary loader
import sqlWasm from '../node_modules/sql.js/dist/sql-wasm.wasm';
import { AIProviderConfig, DEFAULT_AI_PROVIDER } from './types';

const DB_FILE_NAME = 'ai-diary-mentor.db';
const DB_VERSION = 1;

/**
 * SQLite 数据库管理类
 * 使用 sql.js (WASM) 在插件目录下持久化存储 API 供应商配置
 */
export class DatabaseManager {
	private db: SqlJsDatabase | null = null;
	private dbPath: string = '';

	constructor(
		private readBinary: (path: string) => Promise<ArrayBuffer>,
		private writeBinary: (path: string, data: ArrayBuffer) => Promise<void>,
		private exists: (path: string) => Promise<boolean>,
		private pluginDir: string,
	) {
		this.dbPath = `${this.pluginDir}/${DB_FILE_NAME}`;
	}

	// ─── Lifecycle ─────────────────────────────────────────

	/** 初始化数据库：加载 WASM，打开或创建 .db 文件 */
	async init(): Promise<void> {
		const SQL = await initSqlJs({
			wasmBinary: sqlWasm as ArrayBuffer,
		});

		const fileExists = await this.exists(this.dbPath);
		if (fileExists) {
			const buffer = await this.readBinary(this.dbPath);
			this.db = new SQL.Database(new Uint8Array(buffer));
		} else {
			this.db = new SQL.Database();
		}

		this.ensureSchema();
	}

	/** 将数据库持久化到磁盘 */
	async save(): Promise<void> {
		if (!this.db) return;
		const data = this.db.export();
		await this.writeBinary(this.dbPath, data.buffer as ArrayBuffer);
	}

	/** 关闭数据库连接 */
	close(): void {
		if (this.db) {
			this.db.close();
			this.db = null;
		}
	}

	// ─── Schema ────────────────────────────────────────────

	private ensureSchema(): void {
		if (!this.db) return;

		// 版本管理表
		this.db.run(`
			CREATE TABLE IF NOT EXISTS schema_version (
				version INTEGER NOT NULL
			)
		`);

		// 检查当前版本
		const versionResult = this.db.exec('SELECT version FROM schema_version LIMIT 1');
		const currentVersion = versionResult.length > 0 && versionResult[0]?.values[0]?.[0]
			? Number(versionResult[0].values[0][0])
			: 0;

		if (currentVersion < DB_VERSION) {
			this.migrateSchema(currentVersion);
		}
	}

	private migrateSchema(fromVersion: number): void {
		if (!this.db) return;

		if (fromVersion < 1) {
			// 初始 schema：AI 供应商配置表
			this.db.run(`
				CREATE TABLE IF NOT EXISTS ai_providers (
					id TEXT PRIMARY KEY,
					name TEXT NOT NULL,
					provider TEXT NOT NULL DEFAULT 'openai',
					api_key TEXT NOT NULL DEFAULT '',
					endpoint TEXT NOT NULL DEFAULT '',
					model TEXT NOT NULL DEFAULT '',
					temperature REAL NOT NULL DEFAULT 0.7,
					max_tokens INTEGER NOT NULL DEFAULT 4096
				)
			`);

			// 元数据表：存储 activeProviderId 等
			this.db.run(`
				CREATE TABLE IF NOT EXISTS metadata (
					key TEXT PRIMARY KEY,
					value TEXT NOT NULL
				)
			`);
		}

		// 更新版本号
		this.db.run('DELETE FROM schema_version');
		this.db.run('INSERT INTO schema_version (version) VALUES (?)', [DB_VERSION]);
	}

	// ─── AI Provider CRUD ──────────────────────────────────

	/** 获取所有供应商配置 */
	getAllProviders(): AIProviderConfig[] {
		if (!this.db) return [{ ...DEFAULT_AI_PROVIDER }];

		const results = this.db.exec(`
			SELECT id, name, provider, api_key, endpoint, model, temperature, max_tokens
			FROM ai_providers ORDER BY rowid
		`);

		if (!results[0] || results[0].values.length === 0) {
			return [];
		}

		return results[0].values.map(row => ({
			id: String(row[0]),
			name: String(row[1]),
			provider: String(row[2]) as AIProviderConfig['provider'],
			apiKey: String(row[3]),
			endpoint: String(row[4]),
			model: String(row[5]),
			temperature: Number(row[6]),
			maxTokens: Number(row[7]),
		}));
	}

	/** 根据 ID 获取供应商配置 */
	getProvider(id: string): AIProviderConfig | null {
		if (!this.db) return null;

		const stmt = this.db.prepare(`
			SELECT id, name, provider, api_key, endpoint, model, temperature, max_tokens
			FROM ai_providers WHERE id = ?
		`);
		stmt.bind([id]);

		if (stmt.step()) {
			const row = stmt.get();
			stmt.free();
			return {
				id: String(row[0]),
				name: String(row[1]),
				provider: String(row[2]) as AIProviderConfig['provider'],
				apiKey: String(row[3]),
				endpoint: String(row[4]),
				model: String(row[5]),
				temperature: Number(row[6]),
				maxTokens: Number(row[7]),
			};
		}

		stmt.free();
		return null;
	}

	/** 添加或更新供应商配置 */
	async upsertProvider(config: AIProviderConfig): Promise<void> {
		if (!this.db) return;

		this.db.run(`
			INSERT INTO ai_providers (id, name, provider, api_key, endpoint, model, temperature, max_tokens)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				name = excluded.name,
				provider = excluded.provider,
				api_key = excluded.api_key,
				endpoint = excluded.endpoint,
				model = excluded.model,
				temperature = excluded.temperature,
				max_tokens = excluded.max_tokens
		`, [
			config.id,
			config.name,
			config.provider,
			config.apiKey,
			config.endpoint,
			config.model,
			config.temperature,
			config.maxTokens,
		]);

		await this.save();
	}

	/** 删除供应商配置 */
	async deleteProvider(id: string): Promise<void> {
		if (!this.db) return;

		this.db.run('DELETE FROM ai_providers WHERE id = ?', [id]);
		await this.save();
	}

	// ─── Metadata ──────────────────────────────────────────

	/** 获取元数据值 */
	getMetadata(key: string): string | null {
		if (!this.db) return null;

		const stmt = this.db.prepare('SELECT value FROM metadata WHERE key = ?');
		stmt.bind([key]);

		if (stmt.step()) {
			const row = stmt.get();
			stmt.free();
			return String(row[0]);
		}

		stmt.free();
		return null;
	}

	/** 设置元数据值 */
	async setMetadata(key: string, value: string): Promise<void> {
		if (!this.db) return;

		this.db.run(`
			INSERT INTO metadata (key, value) VALUES (?, ?)
			ON CONFLICT(key) DO UPDATE SET value = excluded.value
		`, [key, value]);

		await this.save();
	}

	// ─── Active Provider ───────────────────────────────────

	/** 获取当前活跃供应商 ID */
	getActiveProviderId(): string {
		return this.getMetadata('activeAIProviderId') ?? '';
	}

	/** 设置当前活跃供应商 ID */
	async setActiveProviderId(id: string): Promise<void> {
		await this.setMetadata('activeAIProviderId', id);
	}

	// ─── Migration ─────────────────────────────────────────

	/** 从旧的 JSON settings 迁移 API 配置到 SQLite */
	async migrateFromSettings(providers: AIProviderConfig[], activeId: string): Promise<void> {
		if (!this.db) return;

		// 仅在数据库中没有任何供应商时才迁移
		const existing = this.getAllProviders();
		if (existing.length > 0) return;

		for (const provider of providers) {
			this.db.run(`
				INSERT OR IGNORE INTO ai_providers (id, name, provider, api_key, endpoint, model, temperature, max_tokens)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			`, [
				provider.id,
				provider.name,
				provider.provider,
				provider.apiKey,
				provider.endpoint,
				provider.model,
				provider.temperature,
				provider.maxTokens,
			]);
		}

		await this.setMetadata('activeAIProviderId', activeId);
		await this.save();
	}
}
