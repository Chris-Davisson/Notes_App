import type { ScratchPage } from '../../contracts/scratch';
import { api } from '../ipc';
import { behavior } from '../../shared/config';

export const sessions = new Map<string, ScratchSession>();
export class ScratchSession {
  page!: ScratchPage;
  private revision = 0;
  private saved = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private writing?: Promise<void>;
  constructor(
    readonly id: string,
    readonly report: (failed: boolean) => void,
  ) {}
  async leave() {
    if (!this.page) return;
    await this.flush();
    await api.invoke('scratch:leave', this.id, this.page.lease);
    sessions.delete(this.id);
  }
  async load(target?: string | null) {
    if (target !== undefined) await this.flush();
    this.page = await api.invoke('scratch:open', this.id, target === undefined ? undefined : { id: target, lease: this.page.lease });
    this.saved = this.revision = 0;
    sessions.set(this.id, this);
  }
  change(active = false) {
    if (active) this.page.draft.activity = Date.now();
    this.revision++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush().catch(() => {}), behavior('richSaveDebounceMs'));
  }
  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.writing) return this.writing.then(() => this.flush());
    if (this.saved === this.revision) return Promise.resolve();
    const rev = this.revision;
    this.writing = api
      .invoke('scratch:save', this.id, { lease: this.page.lease, width: this.page.width, draft: this.page.draft }, rev)
      .then(
        () => {
          this.saved = rev;
          this.report(false);
        },
        () => {
          this.report(true);
          throw new Error('Could not save Scratch. Retry before leaving.');
        },
      )
      .finally(() => {
        this.writing = undefined;
      });
    return this.writing;
  }
}
