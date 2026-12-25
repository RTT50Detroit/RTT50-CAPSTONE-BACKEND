import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uploadRoots = [
  path.join(backendRoot, 'public', 'uploads'),
  path.join(backendRoot, 'routes', 'uploads'),
];
const imageTypes = new Map([
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'], ['.webp', 'image/webp'], ['.gif', 'image/gif'],
]);

export const inlineLegacyImage = async (value, roots = uploadRoots) => {
  if (typeof value !== 'string') return value;
  let pathname = value;
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    const backend = new URL(process.env.BACKEND_URL || 'http://localhost:5000');
    if (url.origin !== backend.origin) return value;
    pathname = url.pathname;
  }
  if (!pathname.startsWith('/uploads/')) return value;
  const relative = decodeURIComponent(pathname.slice('/uploads/'.length));
  if (!relative || path.isAbsolute(relative) || relative.includes('\\')) {
    throw new Error('Invalid legacy profile image path.');
  }
  const type = imageTypes.get(path.extname(relative).toLowerCase());
  if (!type) throw new Error('Unsupported legacy profile image.');
  for (const root of roots) {
    try {
      const actualRoot = await realpath(root);
      const actualFile = await realpath(path.resolve(actualRoot, relative));
      const inside = path.relative(actualRoot, actualFile);
      if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) {
        throw new Error('Invalid legacy profile image path.');
      }
      const info = await stat(actualFile);
      if (!info.isFile() || info.size > 10 * 1024 * 1024) {
        throw new Error('Invalid legacy profile image file.');
      }
      return `data:${type};base64,${(await readFile(actualFile)).toString('base64')}`;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new Error('Legacy profile image not found.');
};

export const inlineMemberImages = async (member) => {
  if (member.profileImage) {
    return {
      ...member,
      profileImage: await inlineLegacyImage(member.profileImage),
    };
  }
  return { ...member, ...(member.photo ? { photo: await inlineLegacyImage(member.photo) } : {}) };
};
