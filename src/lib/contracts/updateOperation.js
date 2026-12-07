import { operationsStore } from "#lib/stores/index.js";

/** @param {string} id */
function updateOperation(id) {
  operationsStore.update((store) => ({
    ...store,
    currentOperation: id,
  }));
}

export default updateOperation;
