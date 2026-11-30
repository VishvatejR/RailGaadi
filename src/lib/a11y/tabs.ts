/**
 * Pure ARIA Authoring Practices Guide (`tablist` / `tab` / `tabpanel`) keyboard
 * navigation utilities for horizontal tabs (`A11Y-2`).
 */

export type TabActivationKey = "ArrowRight" | "ArrowLeft" | "Home" | "End";

/**
 * Resolves the next tab index for `ArrowLeft`, `ArrowRight`, `Home`, and `End`
 * with wrap-around navigation. Returns `null` when the key is unrelated so
 * callers avoid stealing normal browser shortcuts.
 */
export function resolveRovingTabIndexMove(
  key: string,
  currentIndex: number,
  tabCount: number
): number | null {
  if (tabCount <= 0) {
    return null;
  }
  switch (key) {
    case "ArrowRight":
      return (currentIndex + 1) % tabCount;
    case "ArrowLeft":
      return (currentIndex - 1 + tabCount) % tabCount;
    case "Home":
      return 0;
    case "End":
      return tabCount - 1;
    default:
      return null;
  }
}

/**
 * Handles `onKeyDown` on a horizontal `role="tab"` control, moving focus cleanly
 * across siblings via `tabRefs` and invoking `onSelect` with the target tab ID.
 */
export function handleHorizontalTabKeyDown<T extends string>(params: {
  readonly event: {
    readonly key: string;
    preventDefault: () => void;
  };
  readonly index: number;
  readonly items: readonly { readonly id: T }[];
  readonly tabRefs: { current: Array<HTMLButtonElement | null> };
  readonly onSelect: (id: T) => void;
}): void {
  const nextIndex = resolveRovingTabIndexMove(
    params.event.key,
    params.index,
    params.items.length
  );
  if (nextIndex === null) {
    return;
  }
  params.event.preventDefault();
  const nextItem = params.items[nextIndex];
  if (!nextItem) {
    return;
  }
  params.onSelect(nextItem.id);
  params.tabRefs.current[nextIndex]?.focus();
}
