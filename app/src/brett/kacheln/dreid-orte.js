// Where 3D tiles show a point, without three.js: `Zeichen` asks for it while the tile itself loads on demand.
const dreidOrte = new Map();
/** Registers how a 3D tile projects `[x, y, z]` into screen coordinates. */
export function registriereDreid(id, ort) {
    dreidOrte.set(id, ort);
    return () => {
        if (dreidOrte.get(id) === ort)
            dreidOrte.delete(id);
    };
}
/** Returns the screen box for a 3D point `[x, y, z]`, or `null` when unavailable or off-screen. */
export function dreidStelle(id, punkt) {
    return dreidOrte.get(id)?.(punkt) ?? null;
}
