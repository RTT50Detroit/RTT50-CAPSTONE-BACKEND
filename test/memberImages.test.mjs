import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, symlink, unlink, rmdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inlineLegacyImage, inlineMemberImages } from '../utils/memberImages.mjs';

test('legacy images are inlined without allowing paths or symlinks outside uploads', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'smg-images-'));
  const root = path.join(directory, 'uploads');
  const picture = path.join(root, 'photo.png');
  const outside = path.join(directory, 'outside.png');
  const link = path.join(root, 'link.png');
  try {
    await mkdir(root);
    await writeFile(picture, 'test-image');
    await writeFile(outside, 'private');
    await symlink(outside, link);
    assert.equal(await inlineLegacyImage('/uploads/photo.png', [root]),
        `data:image/png;base64,${Buffer.from('test-image').toString('base64')}`);
    await assert.rejects(inlineLegacyImage('/uploads/../outside.png', [root]), /Invalid legacy/);
    await assert.rejects(inlineLegacyImage('/uploads/link.png', [root]), /Invalid legacy/);
    await assert.rejects(inlineLegacyImage('/uploads/missing.png', [root]), /not found/);
    assert.equal(await inlineLegacyImage('https://images.example.invalid/photo.png', [root]),
        'https://images.example.invalid/photo.png');
    const result = await inlineMemberImages({ profileImage: '/images/male.png', photo: '/uploads/missing.png' });
    assert.equal(result.profileImage, '/images/male.png');
  } finally {
    await unlink(link);
    await unlink(picture);
    await unlink(outside);
    await rmdir(root);
    await rmdir(directory);
  }
});
