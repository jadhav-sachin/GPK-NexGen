import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { language } from '@nivaran/contracts'
import { reviewStrings } from '../../../Frontend/src/review/strings.js'

for (const width of [320,360,768,1440]) {
  test('review shells at '+width, async ({page}, info)=>{
    const errors: string[] = []
    page.on('pageerror',e=>errors.push(e.message))
    await page.setViewportSize({width,height:900})
    await page.goto('http://127.0.0.1:5179/review.html')
    for (const locale of language.options) {
      const s = reviewStrings[locale]
      expect(Object.keys(s).sort()).toEqual(Object.keys(reviewStrings.en).sort())
      await page.getByRole('combobox').first().selectOption(locale)
      for (const role of ['citizen','officer'] as const) {
        await page.getByRole('link',{name:s[role],exact:true}).click()
        await expect(page.getByRole('heading',{level:1})).toHaveText(role==='citizen'?s.cases:s.queue)
        await expect(page.locator('html')).toHaveAttribute('lang',locale)
        const choice=page.getByLabel(s.filter)
        await choice.selectOption('sent')
        if(role==='citizen') await expect(page.getByRole('status')).toHaveText(s.empty)
        else await expect(page.locator('article')).toHaveCount(1)
        await choice.selectOption('all')
        await page.locator('summary').first().focus()
        await page.keyboard.press('Enter')
        await expect(page.getByText(s.note).first()).toBeVisible()
        await page.evaluate(()=>document.fonts.ready.then(()=>true))
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
        if(locale!=='en' && (width===360 || width===1440)){
          await page.screenshot({path:info.outputPath(role+'-'+locale+'.png'),fullPage:true})
          expect((await new AxeBuilder({page}).analyze()).violations.map(v=>v.id)).toEqual([])
        }
      }
    }
    await page.goBack()
    await page.reload()
    await expect(page.getByRole('heading',{level:1})).toHaveText(reviewStrings.mr.cases)
    expect(errors).toEqual([])
  })
}
test('release excludes the review document and fixture references',async ({page})=>{
  await page.goto('/review.html')
  await expect(page.locator('.review-grid')).toHaveCount(0)
  await expect(page.getByText('DEMO–041',{exact:false})).toHaveCount(0)
})
