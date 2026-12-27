export async function selectOption(page, label, option, scope=page){const trigger=scope.getByRole('combobox',{name:label,exact:true});await trigger.click();await page.getByRole('option',{name:option,exact:true}).click();await trigger.waitFor({state:'visible'})}
export async function chooseSegment(page, label, option){
  const group=page.getByRole('radiogroup',{name:label,exact:true})
  const radio=group.getByRole('radio',{name:option,exact:true})
  await radio.check()
  if(!await radio.isChecked())throw Error('selection failed: '+option)
}
export async function themeOption(page, theme){
  await chooseSegment(page,'主题',({light:'浅色',dark:'深色',system:'跟随系统'})[theme])
}
