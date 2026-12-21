/*
 * Tabs: a row of them over the panel each shows.
 */

export interface Tab {
  label: string;
  content: HTMLElement;
}

export function makeTabs(tabs: Tab[]): HTMLElement {
  const root = document.createElement('div');
  root.className = 'tab-root';

  const bar = document.createElement('div');
  bar.className = 'tab-bar';

  const panels = document.createElement('div');
  panels.className = 'tab-panels';

  const btns: HTMLButtonElement[] = [];

  tabs.forEach((tab, i) => {
    const btn = document.createElement('button');
    btn.className = 'tab-btn' + (i === 0 ? ' tab-btn--active' : '');
    btn.textContent = tab.label;
    bar.appendChild(btn);
    btns.push(btn);

    tab.content.classList.add('tab-panel');
    if (i !== 0) tab.content.classList.add('tab-panel--hidden');
    panels.appendChild(tab.content);

    btn.addEventListener('click', () => {
      btns.forEach(b => b.classList.remove('tab-btn--active'));
      tabs.forEach(t => t.content.classList.add('tab-panel--hidden'));
      btn.classList.add('tab-btn--active');
      tab.content.classList.remove('tab-panel--hidden');
    });
  });

  root.appendChild(bar);
  root.appendChild(panels);
  return root;
}
