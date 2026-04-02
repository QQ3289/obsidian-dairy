import { App, normalizePath } from 'obsidian';
import { MentorInfo, StyleInfo, PluginSettings } from './types';

export class FileManager {
  constructor(
    private app: App,
    private getSettings: () => PluginSettings,
    private getPluginDir: () => string,
  ) {}

  getTemplatesPath(): string {
    return normalizePath(this.getPluginDir() + '/' + this.getSettings().templatesPath);
  }

  getMentorsPath(): string {
    return normalizePath(this.getPluginDir() + '/' + this.getSettings().mentorsPath);
  }

  getStylesPath(): string {
    return normalizePath(this.getPluginDir() + '/' + this.getSettings().stylesPath);
  }

  private async ensureFolder(folderPath: string): Promise<void> {
    const parts = folderPath.split('/');
    let currentPath = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      currentPath = currentPath === '' ? part : `${currentPath}/${part}`;
      const pathExists = await this.app.vault.adapter.exists(currentPath);
      if (!pathExists) {
        await this.app.vault.adapter.mkdir(currentPath);
      }
    }
  }

  async ensureFolders(): Promise<void> {
    await this.ensureFolder(this.getTemplatesPath());
    await this.ensureFolder(this.getMentorsPath());
    await this.ensureFolder(this.getStylesPath());
  }

  // Templates
  async listTemplates(): Promise<string[]> {
    const path = this.getTemplatesPath();
    if (!(await this.app.vault.adapter.exists(path))) {
      console.warn(`Templates folder not found: ${path}`);
      return [];
    }

    try {
      const listed = await this.app.vault.adapter.list(path);
      return listed.files
        .map(f => f.split('/').pop() || f)
        .filter(f => f.endsWith('.md') || f.endsWith('.txt'));
    } catch (e) {
      console.error(`Failed to list templates at ${path}`, e);
      return [];
    }
  }

  async readTemplate(fileName: string): Promise<string> {
    const path = normalizePath(this.getTemplatesPath() + '/' + fileName);
    if (!(await this.app.vault.adapter.exists(path))) {
      throw new Error(`Template file not found: ${fileName}`);
    }
    try {
      return await this.app.vault.adapter.read(path);
    } catch (e) {
      throw new Error(`Failed to read template file: ${fileName}. ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async writeTemplate(fileName: string, content: string): Promise<void> {
    const path = normalizePath(this.getTemplatesPath() + '/' + fileName);
    try {
      await this.ensureFolder(this.getTemplatesPath());
      await this.app.vault.adapter.write(path, content);
    } catch (e) {
      throw new Error(`Failed to write template file: ${fileName}. ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async deleteTemplate(fileName: string): Promise<void> {
    const path = normalizePath(this.getTemplatesPath() + '/' + fileName);
    if (await this.app.vault.adapter.exists(path)) {
      try {
        await this.app.vault.adapter.remove(path);
      } catch (e) {
        throw new Error(`Failed to delete template file: ${fileName}. ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // Mentors
  async listMentors(): Promise<MentorInfo[]> {
    const path = this.getMentorsPath();
    if (!(await this.app.vault.adapter.exists(path))) {
      console.warn(`Mentors folder not found: ${path}`);
      return [];
    }

    try {
      const listed = await this.app.vault.adapter.list(path);
      const files = listed.files
        .map(f => f.split('/').pop() || f)
        .filter(f => f.endsWith('.md') || f.endsWith('.txt'));

      const mentors: MentorInfo[] = [];
      for (const fileName of files) {
        const id = fileName.replace(/\.(md|txt)$/, '');
        const filePath = normalizePath(path + '/' + fileName);
        const fileContent = await this.app.vault.adapter.read(filePath);
        mentors.push({ id, fileName, content: fileContent });
      }
      return mentors;
    } catch (e) {
      console.error(`Failed to list mentors at ${path}`, e);
      return [];
    }
  }

  async readMentor(id: string): Promise<string> {
    const basePath = this.getMentorsPath();
    const mdPath = normalizePath(basePath + '/' + id + '.md');
    const txtPath = normalizePath(basePath + '/' + id + '.txt');

    let targetPath: string | null = null;
    if (await this.app.vault.adapter.exists(mdPath)) {
      targetPath = mdPath;
    } else if (await this.app.vault.adapter.exists(txtPath)) {
      targetPath = txtPath;
    }

    if (!targetPath) {
      throw new Error(`Mentor file not found for id: ${id}`);
    }

    try {
      return await this.app.vault.adapter.read(targetPath);
    } catch (e) {
      throw new Error(`Failed to read mentor: ${id}. ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async writeMentor(id: string, content: string, ext = '.md'): Promise<void> {
    const path = normalizePath(this.getMentorsPath() + '/' + id + ext);
    try {
      await this.ensureFolder(this.getMentorsPath());
      await this.app.vault.adapter.write(path, content);
    } catch (e) {
      throw new Error(`Failed to write mentor: ${id}. ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async deleteMentor(id: string): Promise<void> {
    const basePath = this.getMentorsPath();
    const mdPath = normalizePath(basePath + '/' + id + '.md');
    const txtPath = normalizePath(basePath + '/' + id + '.txt');

    try {
      if (await this.app.vault.adapter.exists(mdPath)) {
        await this.app.vault.adapter.remove(mdPath);
      }
      if (await this.app.vault.adapter.exists(txtPath)) {
        await this.app.vault.adapter.remove(txtPath);
      }
    } catch (e) {
      throw new Error(`Failed to delete mentor: ${id}. ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Styles  
  async listStyles(): Promise<StyleInfo[]> {
    const path = this.getStylesPath();
    if (!(await this.app.vault.adapter.exists(path))) {
      console.warn(`Styles folder not found: ${path}`);
      return [];
    }

    try {
      const listed = await this.app.vault.adapter.list(path);
      const files = listed.files
        .map(f => f.split('/').pop() || f)
        .filter(f => f.endsWith('.md') || f.endsWith('.txt'));

      const styles: StyleInfo[] = [];
      for (const fileName of files) {
        const id = fileName.replace(/\.(md|txt)$/, '');
        const filePath = normalizePath(path + '/' + fileName);
        const fileContent = await this.app.vault.adapter.read(filePath);
        styles.push({ id, fileName, content: fileContent });
      }
      return styles;
    } catch (e) {
      console.error(`Failed to list styles at ${path}`, e);
      return [];
    }
  }

  async readStyle(id: string): Promise<string> {
    const basePath = this.getStylesPath();
    const mdPath = normalizePath(basePath + '/' + id + '.md');
    const txtPath = normalizePath(basePath + '/' + id + '.txt');

    let targetPath: string | null = null;
    if (await this.app.vault.adapter.exists(mdPath)) {
      targetPath = mdPath;
    } else if (await this.app.vault.adapter.exists(txtPath)) {
      targetPath = txtPath;
    }

    if (!targetPath) {
      throw new Error(`Style file not found for id: ${id}`);
    }

    try {
      return await this.app.vault.adapter.read(targetPath);
    } catch (e) {
      throw new Error(`Failed to read style: ${id}. ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async writeStyle(id: string, content: string, ext = '.md'): Promise<void> {
    const path = normalizePath(this.getStylesPath() + '/' + id + ext);
    try {
      await this.ensureFolder(this.getStylesPath());
      await this.app.vault.adapter.write(path, content);
    } catch (e) {
      throw new Error(`Failed to write style: ${id}. ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async deleteStyle(id: string): Promise<void> {
    const basePath = this.getStylesPath();
    const mdPath = normalizePath(basePath + '/' + id + '.md');
    const txtPath = normalizePath(basePath + '/' + id + '.txt');

    try {
      if (await this.app.vault.adapter.exists(mdPath)) {
        await this.app.vault.adapter.remove(mdPath);
      }
      if (await this.app.vault.adapter.exists(txtPath)) {
        await this.app.vault.adapter.remove(txtPath);
      }
    } catch (e) {
      throw new Error(`Failed to delete style: ${id}. ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
