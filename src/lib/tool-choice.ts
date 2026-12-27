export type ToolId = 'split'|'audio'|'frames'|'subtitle'|'speech'|'info'|'merge'|'trim'|'remux'|'mute'|'sheet'|'smart'|'convert'|'mux'|'proof'|'keys'
export interface ToolChoice {id:ToolId;title:string;hint:string}
export function toolDestination(id:ToolId) {
  switch(id){
    case 'merge': case 'trim': case 'remux': case 'mute': case 'audio': case 'subtitle': case 'mux': return 'container'
    case 'smart': case 'sheet': case 'frames': return 'frames'
    case 'convert': case 'speech': case 'proof': return 'captions'
    default: return 'split'
  }
}
