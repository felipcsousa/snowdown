// Cascade order is load-bearing: presentation → touch/phone overrides →
// menu themes → title screen (each sheet may override the previous one).
import './style.css';
import './style/presentation.css';
import './style/touch-controls.css';
import './style/phone-layout.css';
import './style/low-poly-menus.css';
import './style/title-screen.css';
import './style/notebook.css';
import { GameApp } from './app/GameApp';
import type { ControlMode } from './simulation/controls/ControlTypes';

const container = document.getElementById('app');
const boot = document.getElementById('boot');

if (!container) throw new Error('Elemento #app não encontrado');

const app = new GameApp(container);

// Modo pré-selecionado via hash (#simple / #pro) pula o menu.
const hashMode = /^#(simple|pro)$/.exec(location.hash)?.[1] as ControlMode | undefined;

const run = hashMode ? app.beginRun(hashMode) : Promise.resolve(app.showModeMenu());

run
  .then(() => {
    boot?.remove();
  })
  .catch((error: unknown) => {
    if (boot) {
      boot.textContent = `Erro ao iniciar: ${error instanceof Error ? error.message : String(error)}`;
      boot.classList.add('boot-error');
    }
    throw error;
  });

window.addEventListener('pagehide', () => app.dispose(), { once: true });
