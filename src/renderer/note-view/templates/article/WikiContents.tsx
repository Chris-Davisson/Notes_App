import type { Section } from '../../../../shared/note-html/note';
import { Icon } from '../../../styles/Icon';
import { Contents } from '../../content';

export function WikiContents({ sections, current, jump, heading = 'Contents' }: {
  sections: readonly Section[]; current: number; jump(block: number): void; heading?: string | undefined;
}) {
  return (
    <details className="wiki-outline" onToggle={event => {
      if (!event.currentTarget.open) return;
      const list = event.currentTarget.querySelector('.note-contents');
      const item = list?.querySelector<HTMLElement>('[aria-current]');
      if (list && item) list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
    }}>
      <summary><Icon name="bullet" />{heading}</summary>
      <Contents sections={sections} current={current} jump={jump} />
    </details>
  );
}
