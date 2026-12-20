const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { artifacts, ethers } = require("hardhat");

// The app carries hand-written copies of the contract interfaces. They must say what the contracts say.
const ROOT = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

/** Names, types, "indexed" and return values; not parameter names. */
async function contractInterface(name) {
    const { abi } = await artifacts.readArtifact(name);
    return fragments(abi);
}

function fragments(abi) {
    return new ethers.utils.Interface(abi).fragments
        .filter((f) => f.type === "function" || f.type === "event")
        .map((f) => f.format(ethers.utils.FormatTypes.minimal).replace(/ (?!indexed|returns|view|payable)\w+(?=[,)])/g, ""))
        .map((text) => text.replace(/tuple\(([^)]*)\)/g, (_, fields) => `tuple(${fields.replace(/ \w+(?=,|$)/g, "")})`));
}

describe("Interfaces in the app", function () {
    for (const [file, contract] of [
        ["frontend/src/services/blockchain.ts", "NoteRegistry"],
        ["frontend/src/features/workspace/crypto/sharingContract.ts", "NoteRegistryWithAccessControl"],
    ]) {
        it(`${file} matches ${contract}`, async function () {
            const declared = [...read(file).matchAll(/["'`]((?:function|event) [^"'`]+)["'`]/g)].map((m) => m[1]);
            expect(declared).to.not.be.empty;
            const real = await contractInterface(contract);
            for (const fragment of fragments(declared)) {
                expect(real).to.include(fragment);
            }
        });
    }

    it("the backend calls only functions and events NoteRegistry has", async function () {
        const java = read("backend/src/main/java/com/modulo/blockchain/contracts/NoteRegistry.java");
        const called = [...java.matchAll(/FUNC_\w+ = "(\w+)"|new Event\("(\w+)"/g)].map((m) => m[1] || m[2]);
        expect(called).to.not.be.empty;
        const { abi } = await artifacts.readArtifact("NoteRegistry");
        const names = abi.map((item) => item.name);
        for (const name of called) {
            expect(names).to.include(name);
        }
    });
});
