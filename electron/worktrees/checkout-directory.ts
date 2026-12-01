import { stat } from 'node:fs/promises';

export const checkoutDirectoryMissing = async (folder: string): Promise<boolean> => {
  try {
    return !(await stat(folder)).isDirectory();
  } catch (error) {
    if (error instanceof Error && 'code' in error) {
      return error.code === 'ENOENT' || error.code === 'ENOTDIR';
    }
    return false;
  }
};
