import { createApp } from 'vue'
import { applyRequestedStorageReset } from './lib/reset-storage'
import './assets/style.css'
import './assets/workbench.css'
import './assets/unified-workbench.css'
import './assets/fluent-theme.css'
import './assets/fluent-controls.css'
import './assets/fluent-player.css'
import './assets/studio.css'
import './fluent-register'

async function bootstrap(){
 try{await applyRequestedStorageReset()}catch(error){console.warn('本地存储清理请求无法读取',error)}
 const workbench=new URLSearchParams(location.search).has('workbench') || ['#tools','#captions'].includes(location.hash)
 const {default:App}=workbench ? await import('./App.vue') : await import('./toolbox/ToolboxPages.vue')
 createApp(App).mount('#app')
}
void bootstrap()
