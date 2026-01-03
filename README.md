# Aether-VM Protector Deobfuscator

A command-line tool that completely defeats [Aether-VM Protector](https://github.com/kitty22520/aether-ps-vm), extracting original source code from its "polymorphic virtual machine" in seconds.

## What Is Aether-VM Protector?

From their repo:

> A "simple" JavaScript obfuscation tool that transforms critical code into a self-mutating (pseudo), polymorphic virtual machine.

They claim:
- "Polymorphic VM Engine" where no two VMs are the same
- "Self-Mutating Opcodes" that change at runtime
- AES-128-GCM encryption
- Anti-tampering traps and decoy instructions
- Anti-debugging via timing checks and DevTools detection
- Layering support (VM inside a VM)

Credit where it's due: their README actually includes a disclaimer admitting "a determined and skilled adversary can, with sufficient time and effort, reverse-engineer any client-side protection." At least they're honest about that.

But "sufficient time and effort"? This deobfuscator took less than a day to write and defeats every protection they offer.

## Why It's Garbage

### The "Polymorphic" VM Is Just Shuffled Variable Names

The VM isn't polymorphic in any meaningful sense. The opcode handlers do the exact same things every time - PUSH, POP, XOR, DECRYPT, EVAL. The only thing that changes is which number maps to which operation. It's a lookup table with randomized keys. They called it polymorphism.

You can identify every single opcode by looking at the AST structure of its handler:
- Handler has `TextDecoder` + `pop()` calls? It's a decode operation.
- Handler has `crypto.subtle.decrypt`? It's the AES decryption.
- Handler calls `eval()`? Congrats, you found where the original code comes out.

The "polymorphism" is defeated by pattern matching. Not even clever pattern matching.

### The "Self-Mutating" Opcodes Are Predictable

The mutation system has three modes:
- Mode 0: Swap pairs of opcodes
- Mode 1: Rotate opcodes
- Mode 2: Do literally nothing

The mutation opcode is trivially identifiable (it's the one followed by a switch with cases 0, 1, 2), and since you can see the mutation happening, you just replay it to track the current opcode table. "Self-mutating" sounds scary until you realize the mutations are embedded in the bytecode you're analyzing.

### The AES Encryption Key Is In The Payload

Yes, the bytecode is AES-128-GCM encrypted. The key, IV, and ciphertext are all pushed onto the VM stack *from the bytecode itself*. Encrypting something and then handing over the key in the same package adds zero protection. The AES layer is purely decorative.

The decryption literally works like this:
1. Read the key from the stack
2. Read the IV from the stack  
3. Read the ciphertext from the stack
4. Call `crypto.createDecipheriv()` with those values
5. Get the original source code

We do exactly this in about 30 lines of Node.js.

### The Async Crypto Doesn't Help

They use `crypto.subtle.decrypt()` which is async and browser-only - so you'd think you need to actually execute the VM to get the decrypted output, right? Wrong.

Since all the crypto parameters are pushed onto the stack from static bytecode, we just replay the stack operations without executing anything. We read the PUSH instructions, extract the byte arrays, and decrypt using Node's synchronous `crypto` module. Their "runtime-only" decryption becomes a static extraction. The VM never runs.

### The "Anti-Tampering Traps" Do Nothing

The fake opcodes and "decoy instructions" are NOPs. They push things onto a stack and pop them off. They call `Date.now()` and throw away the result. They create `Set` objects and immediately discard them. They do math that affects nothing.

These aren't traps. They're padding. Our deobfuscator classifies them as NOPs and skips them entirely.

### The Anti-Debug Is Embarrassing

The anti-debugging consists of:
- `performance.now()` timing checks that trigger empty for-loops (wow, you wasted 100ms of my CPU time)
- `console.clear()` calls (oh no, my console)
- Getter/setter traps on objects with names like `_e244` that set boolean flags nobody checks
- Infinite `while(true) {}` loops that only run if you're debugging (cool, we're doing static analysis)

All of this is removed with a single AST traversal. The timing checks are especially funny because they don't even do anything meaningful when triggered - they just spin the CPU.

### "Layering" Just Means Running This Tool Twice

Their "VM inside a VM" feature means you run the deobfuscator recursively. The inner VM has all the same weaknesses as the outer one. It's turtles all the way down, and every turtle is made of tissue paper.

### The Naming Scheme Screams "DEOBFUSCATE ME"

Every opcode value follows the pattern `a_[hex]`. Every obfuscated variable is `_0x[hex]` or `_[digits]`. It's like they put a neon sign on every identifier saying "THIS IS OBFUSCATED CODE." Finding the opcode table takes one regex: `/a_[a-fA-F0-9]+/`. Thanks for making it easy.

### Block Mode Is Literally Marked "UNSTABLE"

From their own README:

> #### 1. Block Mode (Default) - Still WIP [UNSTABLE]

They shipped a feature they admit doesn't work properly. As the default mode. Bold strategy.

### The Bytecode Format Is Baby's First Parser

The bytecode is just varint-length-prefixed byte arrays. No compression, no custom encoding, no obfuscation of the bytecode structure itself. It's the kind of format you'd write in a weekend tutorial. Reading it is trivial:

```javascript
function readVarint() {
  let value = 0, shift = 0;
  while (offset < bytes.length) {
    const byte = bytes[offset++];
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return value;
    shift += 7;
  }
  return value;
}
```

That's it. That's the entire bytecode parser.

### The Opcode Table Is Just Sitting There

They didn't even try to hide it. It's an object literal with numeric keys:

```javascript
const t = {67:"a_f02a6f",73:"a_3842bb",75:"a_8f5823"...}
```

We find it by looking for objects where the keys are numbers and the values match `a_[hex]`. This takes about 10 lines of code.

### 1 Star on GitHub

The marketplace has evaluated this product and rendered its verdict.

### Fully Reversed In Under A Day (Without The Source)

The source code of `vm-cli.cjs` is itself obfuscated - they ship it minified and protected. Here's the thing: we didn't need it. This entire deobfuscator was written in less than a day by just looking at the *output*. Not by a team. Not with special tools. Just Babel, some pattern matching, and the Node.js crypto module. Their "polymorphic self-mutating VM with AES encryption" was fully defeated - and we never even peeked at how the obfuscator works internally.

## The Deobfuscator

```bash
# Basic usage
node src/index.js obfuscated.js

# Save to file
node src/index.js obfuscated.js -o clean.js

# Show before/after comparison
node src/index.js obfuscated.js --show-before

# Verbose mode
node src/index.js obfuscated.js -v
```

### What It Does

1. **Finds the opcode table** - It's an object with numeric keys and `a_[hex]` string values. Very subtle.
2. **Finds the bytecode** - It's a base64 string passed to `atob()`. Couldn't miss it if you tried.
3. **Classifies every opcode** - AST pattern matching on the switch case handlers.
4. **Tracks mutations** - Replays the deterministic mutation operations.
5. **Decrypts AES payloads** - Extracts key/IV/ciphertext from the stack, calls Node's crypto module.
6. **Extracts the original code** - The EVAL opcode handler literally calls `eval()` on the decrypted source. We just grab it before that happens.

### Example

**Input: 50KB of "protected" bytecode garbage**

**Output:**
```javascript
(function () {
  var API_KEY = "sk_live_abc123";
  var SECRET_TOKEN = "secret_token_xyz";
  
  function calculateTotal(items) {
    return items.reduce(function (sum, item) {
      return sum + item.price * item.quantity;
    }, 0);
  }
  
  function validateOrder(order) {
    if (!order.items || order.items.length === 0) {
      return { valid: false, error: "No items in order" };
    }
    return { valid: true, total: calculateTotal(order.items) };
  }
})();
```

All your secrets, right there. API keys, business logic, everything.

## Installation

```bash
npm install
```

## The Actual Problem

VM-based obfuscation *can* be effective when done right. A well-designed VM obfuscator can:
- Derive keys from runtime state that's hard to predict statically
- Mutate instruction semantics in ways that require dynamic analysis
- Implement real integrity checks with meaningful consequences
- Make the cost of reverse engineering high enough to deter casual attackers

Aether-VM Protector does none of this. Every "protection" it offers is fully extractable through static analysis:
- Keys are pushed from bytecode, not derived from runtime
- Mutations are deterministic and embedded in the payload
- "Traps" have no side effects
- The bytecode format is trivial to parse

The result is a tool that adds complexity without adding resistance. Good VM obfuscation raises the bar significantly. This one just moves it sideways.

That said, client-side protection always has limits. If secrets need to stay secret, they belong on a server.

## Transformers

| Transformer | What It Does |
|------------|--------------|
| VM Analysis | Finds opcode tables, bytecode, VM patterns |
| VM Interpreter | Executes bytecode, decrypts AES, extracts code |
| Anti-Debug Remover | Deletes the timing loops and console.clear() calls |
| XOR String Decoder | Decodes their "atomized" strings |
| String Array Decoder | Resolves shuffled string arrays |
| Hex Number Simplifier | `0x1a4` -> `420` |
| Boolean Simplifier | `!![]` -> `true` |
| Member Expression Cleanup | `obj["prop"]` -> `obj.prop` |
| Control Flow Simplifier | Flattens obfuscated switches |
| Dead Code Remover | Removes unreachable garbage |
| Variable Renamer | `_0x4a3f` -> `var_1` |

## Want Actual Protection?

If you're serious about JavaScript protection, check out [PrimeVeil](https://primeveil.com). Unlike Aether-VM Protector:

- Keys aren't shipped alongside the ciphertext
- The protection actually requires effort to reverse
- It's built by people who understand the difference between obfuscation and real protection

Aether-VM Protector is what happens when someone reads about VM-based protection and implements it without understanding why it works (or doesn't). PrimeVeil is what happens when people who've actually reversed protected code build the protection.

## License

MIT - Do whatever you want with it.
