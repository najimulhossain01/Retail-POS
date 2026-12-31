/**
 * StorageService provides persistent local storage caching for offline data.
 */
export class StorageService {
  static get<T>(key: string, defaultValue: T): T {
    try {
      if (typeof window === "undefined" || !window.localStorage) {
        return defaultValue;
      }
      const item = window.localStorage.getItem(key);
      return item ? JSON.parse(item) : defaultValue;
    } catch {
      return defaultValue;
    }
  }

  static set<T>(key: string, value: T): void {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(key, JSON.stringify(value));
      }
    } catch (e) {
      console.error("StorageService.set error:", e);
    }
  }

  static remove(key: string): void {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch (e) {
      console.error("StorageService.remove error:", e);
    }
  }

  static clear(): void {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.clear();
      }
    } catch (e) {
      console.error("StorageService.clear error:", e);
    }
  }
}

export default StorageService;
