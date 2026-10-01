import { isTouchDevice } from '../render/quality';
import type { PreferenceStore, Preferences } from './preferences';
export function settingsMarkup(store: PreferenceStore): string {
  const slider = (key: keyof Preferences, label: string, min = 0, max = 1): string =>
    `<label class="setting-row"><span>${label}</span><input aria-label="${label}" data-pref="${key}" type="range" min="${min}" max="${max}" step="0.05" value="${store.value[key]}"><output>${Math.round(Number(store.value[key]) * 100)}%</output></label>`;
  return `<div class="settings-list"><h2 class="setting-heading">ÁUDIO</h2>${slider('master', 'Volume geral')}${slider('effects', 'Prancha e impactos')}${slider('ambience', 'Ambiente')}${slider('ui', 'Interface e recompensas')}<h2 class="setting-heading">TELA</h2>${slider('hudScale', 'Escala do HUD', 0.6, 1.2)}
    <label class="setting-row"><span>Minimapa</span><input data-pref="minimap" type="checkbox" ${store.value.minimap ? 'checked' : ''}></label>
    <label class="setting-row"><span>Reduzir movimento</span><input data-pref="reducedMotion" type="checkbox" ${store.value.reducedMotion ? 'checked' : ''}></label>
    <label class="setting-row"><span>Qualidade gráfica</span><select data-pref="quality"><option value="high" ${store.value.quality === 'high' ? 'selected' : ''}>Alta</option><option value="low" ${store.value.quality === 'low' ? 'selected' : ''}>Desempenho</option></select></label>
    <p class="settings-note">Qualidade gráfica será aplicada na próxima entrada na montanha. Os demais ajustes são imediatos.</p></div>`;
}
export function bindSettings(root: HTMLElement, store: PreferenceStore, change: () => void): void {
  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-pref]').forEach((control) => {
    control.addEventListener(
      control instanceof HTMLInputElement && control.type === 'range' ? 'input' : 'change',
      () => {
        const key = control.dataset.pref as keyof Preferences;
        const value =
          control instanceof HTMLInputElement && control.type === 'checkbox'
            ? control.checked
            : key === 'quality'
              ? control.value
              : Number(control.value);
        store.update({ [key]: value });
        const output = control.parentElement?.querySelector('output');
        if (output) output.textContent = `${Math.round(Number(value) * 100)}%`;
        change();
      },
    );
  });
}
const keyboardControlsMarkup = `<div class="controls-guide"><p>Comece pelas curvas e pelo salto. Os outros comandos entram conforme você explora a montanha.</p>
  <dl><dt>A / D · stick esquerdo</dt><dd>Fazer curvas e girar no ar</dd><dt>Espaço · A</dt><dd>Saltar</dd><dt>Shift · B</dt><dd>Frear</dd><dt>C · X</dt><dd>Agachar e fazer grab no ar</dd><dt>V · RB</dt><dd>Remar; segure para andar a pé</dd><dt>F · Y</dt><dd>Embarcar no teleférico</dd><dt>M</dt><dd>Abrir o mapa de pistas</dd><dt>G / H</dt><dd>Acelerar / pular o trajeto do lift</dd><dt>Q / E · LT / RT</dt><dd>Controlar borda no modo Pro</dd><dt>W / S · stick vertical</dt><dd>Transferir peso no modo Pro</dd><dt>Esc · Menu</dt><dd>Pausar / continuar</dd></dl></div>`;
const touchControlsMarkup = `<div class="controls-guide"><p>Um polegar pilota, o outro salta. O resto aparece na tela quando for a hora.</p>
  <dl><dt>Polegar esquerdo · lados</dt><dd>Fazer curvas e girar no ar</dd><dt>Polegar esquerdo · para trás</dt><dd>Frear</dd><dt>Polegar esquerdo · para a frente</dt><dd>Remar quando estiver devagar</dd><dt>Saltar</dt><dd>Segure para carregar, solte para saltar</dd><dt>Grab</dt><dd>Agachar no chão, agarrar a prancha no ar</dd><dt>Botão laranja</dt><dd>Pegar o teleférico ou pular para o topo</dd><dt>II · Mapa</dt><dd>Pausar e ver as pistas</dd></dl></div>`;
/** The controls page for the device in hand. */
export function controlsMarkup(): string {
  return isTouchDevice() ? touchControlsMarkup : keyboardControlsMarkup;
}
