/*
 * Modals: a dialog over the page (new file, share, details), closed by its
 * button, a click outside it, or Escape.
 */
export function registerModal() {
    document.addEventListener('click', onModalClick, { capture: true });
    document.addEventListener('Close', onModalClose, { capture: true });
}
function onModalClick(e) {
    const target = e.target;
    if (target.closest('[data-close-modal]') || target.closest('.modal-underlay')) {
        const modal = target.closest('.modal');
        if (modal) {
            e.stopPropagation();
            closeModal(modal);
        }
    }
}
function onModalClose(e) {
    const target = e.target;
    const modal = target.matches('.modal')
        ? target
        : target.closest('.modal');
    if (modal)
        closeModal(modal);
}
export function closeModal(modal) {
    if (modal.classList.contains('closing'))
        return;
    modal.classList.add('closing');
    modal.addEventListener('animationend', () => {
        modal.dispatchEvent(new CustomEvent('noodleos:modalclosed', { bubbles: false }));
        modal.remove();
    }, { once: true });
}
export function makeModal(id) {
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
export function appendModal(modal) {
    document.getElementById('index')?.appendChild(modal);
}
