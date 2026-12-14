// Abre tu billetera en una pestaña nueva y le entrega lo que enviaste.
// Solo tiene permiso sobre la página de la billetera; nada más se lee ni se modifica.
const APP = 'https://jpablofg.github.io/billetera-eventos/';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'captura', title: 'Enviar captura de la pestaña a Mis eventos', contexts: ['page', 'image', 'selection'] });
  chrome.contextMenus.create({ id: 'pagina', title: 'Enviar esta página a Mis eventos', contexts: ['page', 'selection'] });
  chrome.contextMenus.create({ id: 'link', title: 'Enviar este link a Mis eventos', contexts: ['link'] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  try {
    if (info.menuItemId === 'link') return enviar({ url: info.linkUrl, titulo: info.selectionText || '' });
    const datos = { url: tab.url, titulo: tab.title || '' };
    if (info.menuItemId === 'captura') datos.imagen = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 85 });
    return enviar(datos);
  } catch (e) { console.error(e); }
});

chrome.runtime.onMessage.addListener((m, remitente) => {
  // Solo se aceptan mensajes del propio popup de la extensión.
  if (remitente.id === chrome.runtime.id && m && m.tipo === 'enviar') enviar(m.datos);
});

async function enviar(datos) {
  const tab = await chrome.tabs.create({ url: APP + '#/extension' });
  const alCargar = (id, info) => {
    if (id !== tab.id || info.status !== 'complete') return;
    chrome.tabs.onUpdated.removeListener(alCargar);
    chrome.scripting.executeScript({ target: { tabId: tab.id }, func: entregar, args: [datos] }).catch(console.error);
  };
  chrome.tabs.onUpdated.addListener(alCargar);
}

// Corre dentro de la pestaña de la billetera (no en otras páginas).
function entregar(datos) {
  if (location.origin + location.pathname !== 'https://jpablofg.github.io/billetera-eventos/') return;
  sessionStorage.setItem('ev.extension', JSON.stringify(datos));
  window.dispatchEvent(new Event('ev-extension'));
}
