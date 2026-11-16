import { create } from "zustand";
import { requestThesisDialog, useThesisStore } from "./store";

/** Dialog selection belongs to the workspace UI, never to the thesis document. */
export const useBibliographySelection = create<{
	projectId: string | null;
	entryId: string | null;
}>(() => ({ projectId: null, entryId: null }));

export function openBibliographyDialog(entryId?: string): void {
	useBibliographySelection.setState({
		projectId: useThesisStore.getState().projectId,
		entryId: entryId ?? null,
	});
	requestThesisDialog("bibliography");
}
