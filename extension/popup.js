// La extensión no guarda tu sesión ni la URL de tu script: solo abre tu billetera
// y le entrega la captura o el link. La billetera los lee con su propia sesión.
const estado = (t) => { document.getElementById('estado').textContent = t; };
const botones = [...document.querySelectorAll('button')];

async function enviar(conCaptura) {
  botones.forEach((b) => { b.disabled = true; });
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !/^https?:/.test(tab.url || '')) throw new Error('Esta pestaña no se puede enviar.');
    const datos = { url: tab.url, titulo: tab.title || '' };
    if (conCaptura) {
      estado('Capturando la pestaña…');
      datos.imagen = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 85 });
    }
    await chrome.runtime.sendMessage({ tipo: 'enviar', datos });
    window.close();
  } catch (e) {
    estado(e.message || 'No se pudo enviar.');
    botones.forEach((b) => { b.disabled = false; });
  }
}
document.getElementById('captura').addEventListener('click', () => enviar(true));
document.getElementById('link').addEventListener('click', () => enviar(false));
