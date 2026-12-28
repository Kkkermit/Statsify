import { openDB, type IDBPDatabase } from "idb";

/** An IndexedDB database with `stores`, opened by its first use and kept open. */
export function database(name: string, stores: Record<string, IDBObjectStoreParameters | undefined>) {
	let opened: Promise<IDBPDatabase> | null = null;

	function close(): Promise<void> {
		const was = opened;
		opened = null;
		return Promise.resolve(was).then(
			(d) => d?.close(),
			() => undefined,
		);
	}

	async function open(): Promise<IDBPDatabase> {
		opened ??= openDB(name, 1, {
			upgrade(d) {
				for (const [store, options] of Object.entries(stores))
					if (!d.objectStoreNames.contains(store)) d.createObjectStore(store, options);
			},
			// Deleting the database, or a newer version of the app upgrading it in another tab, waits for this.
			blocking: () => void close(),
			// The browser closes it when site data is cleared, say. The next use opens it again.
			terminated: () => void (opened = null),
		}).catch((err: unknown) => {
			opened = null;
			throw err;
		});
		return opened;
	}

	return { open, close };
}
