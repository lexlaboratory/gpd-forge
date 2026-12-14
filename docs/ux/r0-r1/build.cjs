// Build an offline, read-only navigation prototype from local Forge artwork.
const fs=require('node:fs'),path=require('node:path')
const root=path.resolve(__dirname,'../../..')
const read=p=>fs.readFileSync(path.join(root,p))
const ts=require(path.join(root,'ui/node_modules/typescript'))
const paint=ts.transpileModule(String(read('ui/src/smart/art.ts')),{compilerOptions:{target:ts.ScriptTarget.ES2021,module:ts.ModuleKind.CommonJS}}).outputText
const local=p=>fs.readFileSync(path.join(__dirname,p),'utf8')
const data=(type,p)=>'data:image/'+type+';base64,'+read(p).toString('base64')
const html=`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"><title>GPD Forge · Tres propuestas de navegación</title>
<style>${local('layout.css')}</style>
<body><div id="demo"><b>GPD FORGE　/　R1</b><div id="versions"></div><span>Simulación · Sin acceso al equipo</span></div><div id="app"></div>
<script>const device='${data('webp','ui/src/motion/win4.webp')}',brand='${data('svg+xml','ui/public/logo.svg')}'
const exports={};(function(){${paint}})()
${local('demo.js')}</script></body></html>`
fs.writeFileSync(path.join(__dirname,'Forge.html'),html)
