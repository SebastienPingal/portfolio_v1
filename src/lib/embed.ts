// A page shown inside another one (the occult table opens the tools in a grimoire,
// in an iframe): <html data-embed> hides the site's chrome (nav, togglers, background).
// Set before paint by the inline script, read by components after mount.
export const embedInitScript = `(function(){try{if(window.top!==window.self)document.documentElement.setAttribute('data-embed','')}catch(e){document.documentElement.setAttribute('data-embed','')}})()`

export const isEmbedded = () => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-embed')
