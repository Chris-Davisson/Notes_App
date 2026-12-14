import { Compartment } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { vim } from '@replit/codemirror-vim';
import type { ThemeEngine } from '../theme-engine';

/** Keep the same document, selection and undo history when the preference changes. */
export function vimPreference(engine: ThemeEngine | null) {
  const slot = new Compartment();
  const enabled = () => engine?.settings()?.vimKeybindings === true;
  let active = enabled();
  const bindings = () => active ? vim({ status: true }) : [];
  return {
    extension: slot.of(bindings()),
    watch(view: EditorView) {
      return engine?.subscribe(() => {
        if (active === enabled()) return;
        active = enabled();
        view.dispatch({ effects: slot.reconfigure(bindings()) });
      });
    },
  };
}
