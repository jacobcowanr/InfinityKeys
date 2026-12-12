export function passphraseSaltChanged(currentSalt: string, storedSalt: string): boolean {
  return currentSalt !== storedSalt;
}
