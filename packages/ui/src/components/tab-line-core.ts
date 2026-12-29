/** Scrolls the list alone, never the page, by as little as shows the whole of the open tab. */
export function showOpenTab(list: Element): void {
  const open = list.querySelector('[aria-current="page"]')?.parentElement;
  if (!open) return;
  const [line, tab] = [list.getBoundingClientRect(), open.getBoundingClientRect()];
  if (tab.left < line.left) list.scrollLeft -= line.left - tab.left;
  else if (tab.right > line.right)
    list.scrollLeft += Math.min(tab.right - line.right, tab.left - line.left);
}
