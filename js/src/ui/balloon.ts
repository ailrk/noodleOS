/*
 * Balloons: the small notices that come up in a corner (something went
 * wrong, something was done, how far a long task is).
 */

import type { Rational } from '../lib/types.js';

export type Message
  = { kind: 'ErrorMsg';      msg: string; duration: number; }
  | { kind: 'ProgressedMsg'; taskId: number; msg: string; progress: Rational; }
  | { kind: 'InfoMsg';       msg: string; duration: number; }

const longLivedBalloons: Map<number, HTMLElement> = new Map();

export function pushBalloon(message: Message) {
  switch (message.kind) {
    case 'ErrorMsg':      pushErrorMsgBalloon(message.msg, message.duration);               break;
    case 'ProgressedMsg': pushProgressBarBalloon(message.msg, message.taskId, message.progress); break;
    case 'InfoMsg':       pushInfoMsgBalloon(message.msg, message.duration);                break;
  }
}

function pushErrorMsgBalloon(message: string, duration = 3000) {
  const container = document.getElementById('balloon-container')!;
  const balloon = document.createElement('div');
  balloon.classList.add('balloon', 'balloon-err-msg');
  balloon.innerHTML = `<i class="bx bx-error-circle"></i> ${message}`;
  container.appendChild(balloon);
  setTimeout(() => {
    balloon.style.opacity = '0';
    balloon.style.transition = 'opacity 0.5s';
    setTimeout(() => balloon.remove(), 500);
  }, duration);
}

function pushInfoMsgBalloon(message: string, duration = 3000) {
  const container = document.getElementById('balloon-container')!;
  const balloon = document.createElement('div');
  balloon.classList.add('balloon', 'balloon-info-msg');
  balloon.innerHTML = `<i class="bx bx-check-circle"></i> ${message}`;
  container.appendChild(balloon);
  setTimeout(() => {
    balloon.style.opacity = '0';
    balloon.style.transition = 'opacity 0.5s';
    setTimeout(() => balloon.remove(), 500);
  }, duration);
}

function pushProgressBarBalloon(message: string, taskId: number, progress: Rational) {
  const { numerator, denominator } = progress;
  const percent = Math.min(100, Math.max(0, (numerator / denominator) * 100));

  if (longLivedBalloons.get(taskId)) {
    const balloon = document.getElementById(`progress-balloon-${taskId}`);
    if (balloon === null) { deleteLongLivedBalloon(taskId); return; }
    balloon.innerHTML = `
      <span>${message}</span>
      <div class="progress-container"><div class="progress-bar"></div></div>`;
    (balloon.querySelector('.progress-bar') as HTMLElement).style.width = `${percent}%`;
    if (numerator / denominator === 1) {
      setTimeout(() => {
        balloon.style.opacity = '0';
        balloon.style.transition = 'opacity 1s';
        setTimeout(() => deleteLongLivedBalloon(taskId), 1100);
      }, 500);
    }
  } else {
    if (numerator / denominator === 1) return;
    const container = document.getElementById('balloon-container')!;
    const balloon = document.createElement('div');
    balloon.classList.add('balloon', 'balloon-progress-msg');
    balloon.id = `progress-balloon-${taskId}`;
    balloon.innerHTML = `
      <span>${message}</span>
      <div class="progress-container"><div class="progress-bar"></div></div>`;
    (balloon.querySelector('.progress-bar') as HTMLElement).style.width = `${percent}%`;
    container.appendChild(balloon);
    longLivedBalloons.set(taskId, balloon);
  }
}

export function deleteLongLivedBalloon(id: number): number {
  const balloon = longLivedBalloons.get(id);
  if (balloon) { balloon.remove(); longLivedBalloons.delete(id); }
  return longLivedBalloons.size;
}
