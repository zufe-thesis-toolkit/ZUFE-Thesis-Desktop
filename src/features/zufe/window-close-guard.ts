/** Dialog drafts are outside Project until applied; native quit must ask their owner first. */
type WindowCloseGuard = () => boolean | Promise<boolean>;
let activeGuard: WindowCloseGuard | null = null;

export function registerWindowCloseGuard(guard: WindowCloseGuard): () => void {
  activeGuard = guard;
  return () => {
    if (activeGuard === guard) activeGuard = null;
  };
}

export async function prepareThesisWindowClose(): Promise<boolean> {
  return activeGuard ? activeGuard() : true;
}
