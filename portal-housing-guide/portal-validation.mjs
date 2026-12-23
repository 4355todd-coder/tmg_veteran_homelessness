export const stateKeys=["housing-vash-timeline-v1","housing-assistance-ledger-v1","housing-candidates-v1","housing-profile-v1","housing-requests-v1"];
export function validateWorkspace(value){
  if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Invalid workspace.");
  for(const [key,entry]of Object.entries(value)){
    if(!stateKeys.includes(key))throw new Error("Unknown workspace field.");
    if(!entry||typeof entry!=="object")throw new Error("Invalid workspace data.");
    const list=["housing-assistance-ledger-v1","housing-candidates-v1","housing-requests-v1"].includes(key);
    if(list){
      if(!Array.isArray(entry)||entry.length>5000)throw new Error("Invalid record list.");
      const seen=new Set();
      for(const item of entry){
        if(!item||typeof item!=="object"||Array.isArray(item)||typeof item.id!=="string"||!item.id||item.id.length>200||seen.has(item.id))throw new Error("Invalid or duplicate record ID.");seen.add(item.id);
        for(const [field,content]of Object.entries(item)){
          if(field==="history"){if(!Array.isArray(content)||content.length>200||content.some(event=>!event||typeof event!=="object"||Object.values(event).some(v=>typeof v!=="string")))throw new Error("Invalid request history.");}
          else if(["amount","received","requested","approved","paid","rent","standard","share"].includes(field)){if(content!==null&&(typeof content!=="number"||!Number.isFinite(content)||content<0))throw new Error("Invalid amount.");}
          else if(typeof content!=="string")throw new Error("Invalid record text.");
        }
      }
    } else if(Array.isArray(entry))throw new Error("Invalid workspace section.");
    if(key==="housing-profile-v1"){
      if(entry.needs!==undefined&&(!Array.isArray(entry.needs)||entry.needs.some(need=>typeof need!=="string")))throw new Error("Invalid needs list.");
      for(const field of ["income","people"])if(entry[field]!==undefined&&entry[field]!==null&&(typeof entry[field]!=="number"||!Number.isFinite(entry[field])||entry[field]<0))throw new Error("Invalid profile amount.");
      if(entry.cost!==undefined){if(!entry.cost||typeof entry.cost!=="object"||Array.isArray(entry.cost))throw new Error("Invalid housing budget.");for(const [field,amount]of Object.entries(entry.cost)){if(field==="included"){if(typeof amount!=="boolean")throw new Error("Invalid utility selection.");}else if(amount!==null&&(typeof amount!=="number"||!Number.isFinite(amount)||amount<0))throw new Error("Invalid budget amount.");}}
    }
  }
  function visit(entry,depth=0){if(depth>12)throw new Error("Workspace is too deeply nested.");if(typeof entry==="string"&&entry.length>20000)throw new Error("Text field is too long.");if(typeof entry==="number"&&!Number.isFinite(entry))throw new Error("Invalid number.");if(entry&&typeof entry==="object")for(const [key,content]of Object.entries(entry)){if(["__proto__","prototype","constructor"].includes(key))throw new Error("Invalid field name.");visit(content,depth+1);}}
  visit(value);
  if(new TextEncoder().encode(JSON.stringify(value)).length>750000)throw new Error("Workspace exceeds 750 KB.");
  return value;
}
