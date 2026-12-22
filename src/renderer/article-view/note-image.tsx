import { mediaUrl } from '../../contracts/media-protocol';
import { resolveLinkTarget, targetSuffix } from '../../shared/references/resolve';
import { resolveWiki, type RichContext } from '../rich-editor/context';
import { SvgSequence } from '../view-renderers/SvgSequence';
import { cycleInterval } from '../view-renderers/svg-frames';

type ImageContext = Pick<RichContext, 'workspaceId' | 'files' | 'basePath'>;

/** The same workspace picture for a Wiki infobox, board card or Reader cover. */
export function noteImage(ctx: ImageContext, value: string, animate: boolean) {
  const raw = value.trim();
  const wiki = /^!?\[\[([^\]]+)\]\]$/.exec(raw);
  const [name, alias] = wiki ? wiki[1]!.split('|') : [raw];
  const target = name!.trim();
  if (!target || /^[a-z][a-z\d+.-]*:/i.test(target)) return null;
  const suffix = targetSuffix(target);
  const hit = wiki ? resolveWiki(ctx.files, target.slice(0, target.length - suffix.length)) : null;
  const path = hit ? (hit.status === 'resolved' ? hit.path : null) : resolveLinkTarget(ctx.basePath, target);
  if (!path) return null;
  const stat = ctx.files.stat(path);
  if (stat?.kind !== 'file') return null;
  const src = mediaUrl(ctx.workspaceId, path, stat.mtimeMs);
  const interval = animate && /\.svg$/i.test(path) ? cycleInterval(target) : null;
  const caption = alias && !/^\d+(?:x\d+)?$/i.test(alias.trim()) ? alias.trim() : '';
  const content = interval
    ? <SvgSequence key={target} path={path} workspaceId={ctx.workspaceId} files={ctx.files} src={src} alt={caption} interval={interval} />
    : <img src={src} alt={caption} draggable={false} />;
  return { content, caption };
}
