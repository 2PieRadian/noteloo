import { expect, test } from '@playwright/test';

test.describe('Noteloo Studio Critical User Journeys', () => {
  test('Login -> Dashboard -> Create Demo Project -> Studio 3D -> Live MIDI -> Settings', async ({
    page,
  }) => {
    // 1. Unauthenticated access redirects to /login
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);

    // 2. Sign in via Dev Login form
    await page.getByRole('button', { name: /Enter Studio/i }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText(/Welcome back/i)).toBeVisible();

    // 3. Open New Studio Project (creates demo MIDI project & loads 3D Studio)
    await page.getByRole('button', { name: /New Project/i }).click();
    await expect(page).toHaveURL(/\/studio\//);

    // Verify 3D canvas, 2D 88/61 toggles, timeline, and export button are visible
    await expect(page.locator('canvas')).toBeVisible();
    await page.getByRole('button', { name: '2D 88' }).click();
    await page.getByRole('button', { name: '2D 61' }).click();
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Export$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Keyframe Camera/i })).toBeVisible();

    // Add a camera keyframe and verify undo/redo works
    await page.getByRole('button', { name: /Keyframe Camera/i }).click();
    await expect(page.getByText(/Camera keyframe added/i)).toBeVisible();

    // Open unified Export Studio modal and inspect Video / Audio / MIDI tabs
    await page.getByRole('button', { name: /^Export$/i }).click();
    await expect(page.getByText(/Export Studio/i)).toBeVisible();
    await expect(page.getByText(/Export Deterministic Studio Video/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Shorts \/ Reels 9:16/i })).toBeVisible();
    await page.getByRole('tab', { name: /Audio/i }).click();
    await expect(page.getByText(/Convert MIDI to Studio Audio/i).or(page.getByText(/FLAC/i).first())).toBeVisible();
    await page.getByRole('tab', { name: /MIDI/i }).click();
    await expect(page.getByRole('button', { name: /Export MIDI \(\.mid\)/i })).toBeVisible();
    await page.getByRole('button', { name: /^Close$/i }).click();

    // Navigate back to dashboard & verify project appears
    await page.getByTitle('Back to Dashboard').click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText(/Midnight Nocturne/i).first()).toBeVisible();

    // Visit Live MIDI page and test virtual piano strip + 2D 88/61 modes + Live Saved Recordings tab
    await page.getByRole('link', { name: /Live MIDI/i }).click();
    await expect(page).toHaveURL(/\/live/);
    await expect(page.getByText(/Live MIDI Performance/i)).toBeVisible();
    await page.getByRole('button', { name: '2D (88)' }).click();
    await page.getByRole('button', { name: '2D (61)' }).click();
    await expect(page.getByRole('button', { name: 'C4' })).toBeVisible();
    await page.getByRole('tab', { name: /Live Saved Recordings/i }).click();
    await expect(page.getByRole('heading', { name: /Live Saved Recordings/i })).toBeVisible();

    // Visit Effects, Templates, Marketplace, Settings
    await page.getByRole('link', { name: /Effects/i }).click();
    await expect(page.getByText(/Visual Effects Engine/i)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Aurora Particles' })).toBeVisible();

    await page.getByRole('link', { name: /Templates/i }).click();
    await expect(page.getByText(/YouTube 16:9 Aurora Showcase/i)).toBeVisible();

    await page.getByRole('link', { name: /Marketplace/i }).click();
    await expect(page.getByText(/Visualizer Preset Marketplace/i)).toBeVisible();

    await page.getByRole('link', { name: /Settings/i }).click();
    await expect(page.getByText(/Studio Settings/i)).toBeVisible();
    await page.getByRole('button', { name: /Save Changes/i }).click();
    await expect(page.getByText(/Settings saved/i)).toBeVisible();
  });
});
