/*
 * Modals: a dialog over the page (new file, share, details), closed by its
 * button, a click outside it, or Escape.
 */

export function registerModal() {
  document.addEventListener('click', onModalClick, { capture: true });
  document.addEventListener('Close', onModalClose as EventListener, { capture: true });
}

function onModalClick(e: MouseEvent) {
  const target = e.target as Element;
  if (target.closest('[data-close-modal]') || target.closest('.modal-underlay')) {
    const modal = target.closest<HTMLElement>('.modal');
    if (modal) {
      e.stopPropagation();
      closeModal(modal);
    }
  }
}

function onModalClose(e: Event) {
  const target = e.target as Element;
  const modal = target.matches('.modal')
    ? (target as HTMLElement)
    : target.closest<HTMLElement>('.modal');
  if (modal) closeModal(modal);
}

export function closeModal(modal: HTMLElement) {
  if (modal.classList.contains('closing')) return;
  modal.classList.add('closing');
  modal.addEventListener('animationend', () => {
    modal.dispatchEvent(new CustomEvent('noodleos:modalclosed', { bubbles: false }));
    modal.remove();
  }, { once: true });
}

export function makeModal(id: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'modal';
  const underlay = document.createElement('div');
  underlay.className = 'modal-underlay';
  const content = document.createElement('div');
  content.className = 'modal-content';
  content.id = id;
  wrap.appendChild(underlay);
  wrap.appendChild(content);
  return wrap;
}

export function appendModal(modal: HTMLElement): void {
  document.getElementById('index')?.appendChild(modal);
}
