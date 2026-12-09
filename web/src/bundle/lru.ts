/**
 * A tiny least-recently-used cache.
 *
 * Goal shards are ~370 kB of JSON each on the full data, so hovering across
 * the whole sky would otherwise keep every shard alive; a Map keeps insertion
 * order, which is all an LRU needs.
 */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>();

  constructor(readonly capacity: number) {
    if (!(capacity >= 1)) throw new Error("LRU capacity must be at least 1");
  }

  get size(): number {
    return this.map.size;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key) as V;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.capacity) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      this.map.delete(oldest.value);
    }
  }

  keys(): K[] {
    return [...this.map.keys()];
  }
}
