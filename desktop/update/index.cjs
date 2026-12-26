const { newer } = require('./manifest.cjs');
const { latest, download, prune } = require('./download.cjs');
const { prepare, clearStages } = require('./install.cjs');

function createUpdater(options) {
  let state = { status: 'idle' };
  let startup;
  let checking;
  let staging = false;
  let install;
  let stopped = false;

  async function checkOnce() {
    state = { status: 'checking' };
    try {
      // First check runs after the editor has opened successfully. Do not
      // clean a fallback on a failed startup, or while preparing a new one.
      startup ??= prune(options).then(() => clearStages(options).catch(() => {}));
      await startup;
      const item = await latest(options);
      if (!newer(item.version, options.current)) {
        state = { status: 'current' };
        return;
      }
      state = { status: 'downloading', version: item.version };
      const file = await download(options, item);
      if (stopped) return;
      staging = true;
      install = await (options.prepare || prepare)(options, file, item);
      state = { status: 'ready', version: item.version };
    } catch {
      state = { status: 'error' };
      startup = undefined;
    } finally {
      staging = false;
    }
  }

  return {
    state: () => state,
    // A mounted disk image must be detached before the process can exit.
    // Never keep a window open waiting for a network download.
    staging: () => (staging ? checking : undefined),
    check() {
      if (!stopped && !install && !checking)
        checking = checkOnce().finally(() => {
          checking = undefined;
        });
      return checking ?? Promise.resolve();
    },
    quit(normalExit) {
      if (stopped) return false;
      stopped = true;
      if (!normalExit || !install) return false;
      try {
        install();
        return true;
      } catch {
        return false;
      }
    },
  };
}
module.exports = { createUpdater };
