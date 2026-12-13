import type { Page } from '@playwright/test';
import { test, expect, ORIGIN } from './fixture';

/**
 * examples/modal-prompt/index.html, the host side of a permission prompt (docs/API.md#modal-prompts), runs as the page
 * says: what the user does over the guest's frame reaches the guest without the prompt, and nothing of it does while
 * the prompt is open. The example frames a plain document in place of the sandbox element; the same property on the
 * library's sealed view is test/e2e/host-overlay.spec.ts's.
 */

const EXAMPLE = `${ORIGIN}/examples/modal-prompt/index.html`;

const verdict = (page: Page) => page.locator('#verdict').textContent();
const logLines = (page: Page) => page.locator('#log li:not(.empty)').allTextContents();

/** A hover, a click and a key over the guest's first field. */
async function actOnGuest(page: Page) {
    const box = (await page.locator('#frame-box').boundingBox())!;
    const field = await page.frameLocator('#frame-box iframe').locator('#a').boundingBox();
    const at = { x: field!.x + 20, y: field!.y + field!.height / 2 };
    expect(at.y, 'the field is inside the frame').toBeLessThan(box.y + box.height);
    await page.mouse.move(at.x - 10, at.y - 10);
    await page.mouse.move(at.x, at.y, { steps: 4 });
    await page.mouse.click(at.x, at.y);
    await page.keyboard.type('x');
}

test.describe('the modal prompt example', () => {
    test('without the prompt the guest hears the pointer, the click and the key', async ({ page }) => {
        await page.goto(EXAMPLE);
        await actOnGuest(page);
        const lines = (await logLines(page)).join('\n');
        expect(lines).toContain('click on the tooltip field');
        expect(lines).toContain('keydown on the tooltip field');
    });

    test('with the prompt open the guest hears nothing, and the page says so', async ({ page }) => {
        await page.goto(EXAMPLE);
        await page.click('#open-now');
        await expect(page.locator('#prompt')).toHaveAttribute('open', '');
        await actOnGuest(page);
        await page.click('#block');
        expect(await verdict(page)).toContain('the guest heard no click, key or focus, and no pointer move.');
    });

    test('the prompt opened on its timer takes the focus out of a guest field', async ({ page }) => {
        await page.goto(EXAMPLE);
        await page.frameLocator('#frame-box iframe').locator('#c').click();
        await page.evaluate(() => document.getElementById('open-later')!.click()); // starts the timer, the focus stays in the guest
        await expect(page.locator('#prompt')).toHaveAttribute('open', '', { timeout: 6000 });
        await page.keyboard.type('o');
        await page.click('#block');
        const text = await verdict(page);
        // WebKit gives the frame the pointer was over the first move after the modal opened, at a point inside it
        // (docs/API.md#modal-prompts); no engine gives it a click, a key or the focus.
        expect(text).toMatch(/heard no click, key or focus(, and no pointer move\.|\. It got 1 pointer move:)/);
        expect(text).toContain('lost it when the prompt opened');
    });
});
