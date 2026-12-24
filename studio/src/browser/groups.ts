export const bibFile = 'references.bib';
export type Group = { tabs: string[]; active: string };
export type Editors = { groups: Group[]; focus: number };
export const single = (id = ''): Editors => ({ groups: [{ tabs: id ? [id] : [], active: id }], focus: 0 });
export function openTab(state: Editors, id: string, index = state.focus): Editors {
  const groups = state.groups.slice();
  const group = groups[index];
  if (!group || !id) return state;
  groups[index] = { tabs: group.tabs.includes(id) ? group.tabs : [...group.tabs, id], active: id };
  return { groups, focus: index };
}
export function closeTab(state: Editors, id: string, index = state.focus): Editors {
  const groups = state.groups.slice();
  const current = groups[index];
  if (!current) return state;
  const offset = current.tabs.indexOf(id);
  if (offset < 0) return state;
  const tabs = current.tabs.filter((item) => item !== id);
  if (!tabs.length && groups.length > 1) {
    groups.splice(index, 1);
    return { groups, focus: 0 };
  }
  groups[index] = {
    tabs,
    active: id !== current.active ? current.active : (tabs[Math.min(offset, tabs.length - 1)] ?? ''),
  };
  return { groups, focus: state.focus };
}
export function split(state: Editors, index = state.focus): Editors {
  const id = state.groups[index]?.active;
  if (!id || state.groups.length > 1) return state;
  return { groups: [...state.groups, ...single(id).groups], focus: 1 };
}
export function moveTab(state: Editors, id: string, from: number, to: number, before?: string): Editors {
  if (!state.groups[from]?.tabs.includes(id) || !state.groups[to] || before === id) return state;
  const next = openTab(state, id, to);
  const tabs = next.groups[to].tabs.filter((t) => t !== id);
  const index = before ? tabs.indexOf(before) : -1;
  tabs.splice(index === -1 ? tabs.length : index, 0, id);
  next.groups[to].tabs = tabs;
  return from === to ? next : closeTab(next, id, from);
}
