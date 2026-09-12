import './style.css';
import { GameApp } from './app/GameApp';

const container = document.getElementById('app');
const boot = document.getElementById('boot');

if (!container) throw new Error('Elemento #app não encontrado');

const app = new GameApp(container);
app
  .start()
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
