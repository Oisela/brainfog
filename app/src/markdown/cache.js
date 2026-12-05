/** Small bounded cache: the least recently used entry goes first. */
export class LruCache {
    max;
    map = new Map();
    constructor(max) {
        this.max = max;
    }
    get(key) {
        const v = this.map.get(key);
        if (v !== undefined) {
            // Re-insert so the Map's insertion order doubles as recency order.
            this.map.delete(key);
            this.map.set(key, v);
        }
        return v;
    }
    set(key, value) {
        this.map.delete(key);
        this.map.set(key, value);
        if (this.map.size > this.max) {
            const aeltester = this.map.keys().next().value;
            if (aeltester !== undefined)
                this.map.delete(aeltester);
        }
    }
    get size() {
        return this.map.size;
    }
    clear() {
        this.map.clear();
    }
}
