import _traverse from '@babel/traverse';
import * as t from '@babel/types';
import crypto from 'crypto';

const traverse = _traverse.default || _traverse;

export function vmInterpreterTransformer(ast) {
  let changes = 0;
  const warnings = [];
  const extractedCode = [];

  let opcodeTable = null;
  let bytecodePayload = null;
  let vmFunctionName = null;
  let mutationOpcode = null;
  let opcodeSemantics = new Map();

  traverse(ast, {
    VariableDeclarator(path) {
      const { node } = path;
      
      if (t.isObjectExpression(node.init) && t.isIdentifier(node.id)) {
        const props = node.init.properties;
        const opcodeMap = new Map();
        
        for (const prop of props) {
          if (t.isObjectProperty(prop) && t.isNumericLiteral(prop.key)) {
            if (t.isStringLiteral(prop.value) && /^a_[a-fA-F0-9]+$/.test(prop.value.value)) {
              opcodeMap.set(prop.key.value, prop.value.value);
            }
          }
        }
        
        if (opcodeMap.size > 5) {
          opcodeTable = opcodeMap;
          changes++;
        }
      }
    },

    IfStatement(path) {
      const { node } = path;
      if (t.isBinaryExpression(node.test) && node.test.operator === '===') {
        const { left, right } = node.test;
        let potentialMutationOp = null;
        
        if (t.isNumericLiteral(left) && t.isIdentifier(right)) {
          potentialMutationOp = left.value;
        } else if (t.isNumericLiteral(right) && t.isIdentifier(left)) {
          potentialMutationOp = right.value;
        }
        
        if (potentialMutationOp !== null && potentialMutationOp >= 0 && potentialMutationOp < 256) {
          const consequent = node.consequent;
          if (t.isBlockStatement(consequent)) {
            if (hasMutationSwitchPattern(consequent)) {
              mutationOpcode = potentialMutationOp;
            }
          }
        }
      }
    },

    SwitchStatement(path) {
      const { node } = path;
      
      for (const caseNode of node.cases) {
        if (!caseNode.test || !t.isStringLiteral(caseNode.test)) continue;
        const opName = caseNode.test.value;
        if (!/^a_[a-fA-F0-9]+$/.test(opName)) continue;
        
        const semantic = classifyOpcodeHandlerAST(caseNode.consequent);
        opcodeSemantics.set(opName, semantic);
      }
    },

    AssignmentExpression(path) {
      const { node } = path;
      
      if (t.isMemberExpression(node.left) && 
          t.isIdentifier(node.left.object) && node.left.object.name === 'globalThis') {
        const prop = node.left.property;
        if (t.isIdentifier(prop) && prop.name.startsWith('_vm_')) {
          vmFunctionName = prop.name;
        }
      }
    },

    CallExpression(path) {
      const { node } = path;
      
      if (node.arguments.length === 1 && t.isStringLiteral(node.arguments[0])) {
        const str = node.arguments[0].value;
        
        if (str.length > 100 && isBase64Like(str)) {
          try {
            const decoded = Buffer.from(str, 'base64');
            if (decoded.length > 50) {
              bytecodePayload = decoded;
              changes++;
            }
          } catch {}
        }
      }
    }
  });

  function isBase64Like(str) {
    if (str.length < 50) return false;
    return /^[A-Za-z0-9+/=]+$/.test(str);
  }

  if (!opcodeTable || !bytecodePayload) {
    return { changes: 0, warnings: [] };
  }

  if (mutationOpcode === null) {
    mutationOpcode = 179;
  }

  warnings.push(`VM Interpreter: ${opcodeTable.size} opcodes, ${bytecodePayload.length} bytes, mutation=${mutationOpcode}`);
  warnings.push(`Detected ${opcodeSemantics.size} opcode handlers from source`);
  
  const result = interpretBytecode(bytecodePayload, opcodeTable, opcodeSemantics, mutationOpcode, warnings);
  changes++;
  
  if (result.extractedStrings.length > 0) {
    warnings.push(`Extracted ${result.extractedStrings.length} string(s) from VM:`);
    for (const str of result.extractedStrings) {
      const display = str.length < 500 ? str : str.substring(0, 300) + '...[truncated, ' + str.length + ' total chars]';
      warnings.push(`  "${display}"`);
      extractedCode.push(str);
    }
  }
  
  if (result.decryptedBytecode) {
    warnings.push(`Decrypted inner bytecode: ${result.decryptedBytecode.length} bytes`);
  }

  const meaningfulOps = result.trace.filter(t => t.name !== 'NOP' && t.name !== 'UNKNOWN');
  if (meaningfulOps.length > 0) {
    warnings.push(`Execution: ${meaningfulOps.length} meaningful ops of ${result.trace.length} total`);
  }

  return { changes, warnings, extractedCode };
}

function hasMutationSwitchPattern(blockStatement) {
  for (const stmt of blockStatement.body) {
    if (t.isSwitchStatement(stmt)) {
      let hasCase0 = false, hasCase1 = false, hasCase2 = false;
      for (const caseNode of stmt.cases) {
        if (t.isNumericLiteral(caseNode.test)) {
          if (caseNode.test.value === 0) hasCase0 = true;
          if (caseNode.test.value === 1) hasCase1 = true;
          if (caseNode.test.value === 2) hasCase2 = true;
        }
      }
      if (hasCase0 && hasCase1 && hasCase2) return true;
    }
    if (t.isBlockStatement(stmt) && hasMutationSwitchPattern(stmt)) {
      return true;
    }
    if (t.isIfStatement(stmt)) {
      if (stmt.consequent && t.isBlockStatement(stmt.consequent) && hasMutationSwitchPattern(stmt.consequent)) {
        return true;
      }
      if (stmt.alternate && t.isBlockStatement(stmt.alternate) && hasMutationSwitchPattern(stmt.alternate)) {
        return true;
      }
    }
  }
  return false;
}

function classifyOpcodeHandlerAST(consequent) {
  const analysis = {
    hasEval: false,
    hasTextDecoder: false,
    hasCryptoSubtle: false,
    hasImportKey: false,
    pushCount: 0,
    popCount: 0,
    hasXor: false,
    hasAdd: false,
    hasSlice: false,
    hasDateNow: false,
    hasPerformanceNow: false,
    hasSet: false,
    hasMathPow: false,
    hasJSON: false,
    hasSort: false,
    hasForLoop: false,
    hasBreak: false,
    hasFloat64Array: false,
    hasUint8Array: false,
    hasModulo: false,
    hasSwitchInside: false,
    hasLengthMinus1: false,
    hasLengthMinus2: false,
    isEmpty: false
  };

  if (consequent.length === 0) {
    analysis.isEmpty = true;
  } else if (consequent.length === 1 && t.isBreakStatement(consequent[0])) {
    analysis.isEmpty = true;
  }

  function analyzeNode(node) {
    if (!node) return;

    if (t.isCallExpression(node)) {
      const callee = node.callee;
      
      if (t.isSequenceExpression(callee) && callee.expressions.length === 2) {
        const lastExpr = callee.expressions[1];
        if (t.isMemberExpression(lastExpr) && 
            t.isIdentifier(lastExpr.object, { name: 'globalThis' }) &&
            t.isIdentifier(lastExpr.property, { name: 'eval' })) {
          analysis.hasEval = true;
        }
      }
      
      if (t.isMemberExpression(callee)) {
        if (t.isIdentifier(callee.object, { name: 'globalThis' }) &&
            t.isIdentifier(callee.property, { name: 'eval' })) {
          analysis.hasEval = true;
        }
        
        if (t.isIdentifier(callee.property, { name: 'push' })) {
          analysis.pushCount++;
        }
        if (t.isIdentifier(callee.property, { name: 'pop' })) {
          analysis.popCount++;
        }
        if (t.isIdentifier(callee.property, { name: 'slice' })) {
          analysis.hasSlice = true;
        }
        if (t.isIdentifier(callee.property, { name: 'decode' })) {
          if (t.isNewExpression(callee.object) && 
              t.isIdentifier(callee.object.callee, { name: 'TextDecoder' })) {
            analysis.hasTextDecoder = true;
          }
        }
        if (t.isIdentifier(callee.property, { name: 'decrypt' })) {
          if (t.isMemberExpression(callee.object) &&
              t.isIdentifier(callee.object.property, { name: 'subtle' })) {
            analysis.hasCryptoSubtle = true;
          }
        }
        if (t.isIdentifier(callee.property, { name: 'importKey' })) {
          analysis.hasImportKey = true;
        }
        if (t.isIdentifier(callee.property, { name: 'now' })) {
          if (t.isIdentifier(callee.object, { name: 'Date' })) {
            analysis.hasDateNow = true;
          }
          if (t.isIdentifier(callee.object, { name: 'performance' })) {
            analysis.hasPerformanceNow = true;
          }
        }
        if (t.isIdentifier(callee.property, { name: 'pow' })) {
          if (t.isIdentifier(callee.object, { name: 'Math' })) {
            analysis.hasMathPow = true;
          }
        }
        if (t.isIdentifier(callee.property, { name: 'parse' }) ||
            t.isIdentifier(callee.property, { name: 'stringify' })) {
          if (t.isIdentifier(callee.object, { name: 'JSON' })) {
            analysis.hasJSON = true;
          }
        }
        if (t.isIdentifier(callee.property, { name: 'sort' })) {
          analysis.hasSort = true;
        }
        if (t.isIdentifier(callee.property, { name: 'add' }) ||
            t.isIdentifier(callee.property, { name: 'delete' })) {
          analysis.hasSet = true;
        }
      }
      
      if (t.isIdentifier(callee, { name: 'eval' })) {
        analysis.hasEval = true;
      }
    }

    if (t.isNewExpression(node)) {
      if (t.isIdentifier(node.callee, { name: 'Set' })) {
        analysis.hasSet = true;
      }
      if (t.isIdentifier(node.callee, { name: 'Float64Array' })) {
        analysis.hasFloat64Array = true;
      }
      if (t.isIdentifier(node.callee, { name: 'Uint8Array' })) {
        analysis.hasUint8Array = true;
      }
      if (t.isIdentifier(node.callee, { name: 'TextDecoder' })) {
        analysis.hasTextDecoder = true;
      }
    }

    if (t.isBinaryExpression(node)) {
      if (node.operator === '^') {
        analysis.hasXor = true;
      }
      if (node.operator === '+') {
        analysis.hasAdd = true;
      }
      if (node.operator === '%') {
        analysis.hasModulo = true;
      }
      if (node.operator === '-') {
        if (t.isMemberExpression(node.left) && 
            t.isIdentifier(node.left.property, { name: 'length' }) &&
            t.isNumericLiteral(node.right)) {
          if (node.right.value === 1) analysis.hasLengthMinus1 = true;
          if (node.right.value === 2) analysis.hasLengthMinus2 = true;
        }
      }
    }

    if (t.isForStatement(node) || t.isForInStatement(node) || t.isForOfStatement(node)) {
      analysis.hasForLoop = true;
    }

    if (t.isBreakStatement(node)) {
      analysis.hasBreak = true;
    }

    if (t.isSwitchStatement(node)) {
      analysis.hasSwitchInside = true;
    }

    for (const key in node) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        child.forEach(c => { if (c && typeof c === 'object') analyzeNode(c); });
      } else if (child && typeof child === 'object' && child.type) {
        analyzeNode(child);
      }
    }
  }

  for (const node of consequent) {
    analyzeNode(node);
  }

  if (analysis.hasEval) {
    return { name: 'EVAL', handler: 'eval' };
  }
  
  if (analysis.hasCryptoSubtle || analysis.hasImportKey) {
    return { name: 'DECRYPT', handler: 'crypto' };
  }
  
  if (analysis.hasTextDecoder && analysis.popCount >= 10) {
    return { name: 'DECRYPT', handler: 'aes_xor' };
  }
  
  if (analysis.hasTextDecoder && analysis.popCount >= 1) {
    return { name: 'DECODE', handler: 'textdecoder' };
  }
  
  if (analysis.hasSlice && analysis.pushCount > 0) {
    return { name: 'PUSH', handler: 'varint_slice' };
  }
  
  if (analysis.popCount === 2 && analysis.hasXor) {
    return { name: 'XOR', handler: 'xor_arrays' };
  }
  
  if (analysis.popCount === 2 && analysis.hasAdd && analysis.pushCount === 1) {
    return { name: 'ADD', handler: 'add_bytes' };
  }
  
  if (analysis.popCount >= 1 && analysis.pushCount === 0) {
    return { name: 'POP', handler: 'discard' };
  }
  
  if (analysis.popCount === 0 && analysis.pushCount === 1 && analysis.hasLengthMinus1 && !analysis.hasLengthMinus2) {
    return { name: 'DUP', handler: 'dup_top' };
  }
  
  if (analysis.pushCount === 1 && analysis.hasLengthMinus2) {
    return { name: 'DUP2', handler: 'dup_second' };
  }
  
  if (analysis.popCount === 2 && analysis.pushCount === 2 && !analysis.hasAdd && !analysis.hasXor) {
    return { name: 'SWAP', handler: 'swap' };
  }
  
  if (analysis.popCount >= 3 && analysis.pushCount >= 3) {
    return { name: 'ROT3', handler: 'rotate' };
  }
  
  if (analysis.hasDateNow || analysis.hasPerformanceNow) {
    return { name: 'NOP', handler: 'timing_nop' };
  }
  if (analysis.hasSet) {
    return { name: 'NOP', handler: 'set_nop' };
  }
  if (analysis.hasMathPow) {
    return { name: 'NOP', handler: 'math_nop' };
  }
  if (analysis.hasJSON) {
    return { name: 'NOP', handler: 'json_nop' };
  }
  if (analysis.hasSort) {
    return { name: 'NOP', handler: 'sort_nop' };
  }
  if (analysis.hasForLoop && analysis.hasBreak && analysis.popCount === 0 && analysis.pushCount === 0) {
    return { name: 'NOP', handler: 'loop_nop' };
  }
  if (analysis.isEmpty) {
    return { name: 'NOP', handler: 'empty_nop' };
  }
  if ((analysis.hasFloat64Array || analysis.hasUint8Array) && analysis.popCount === 0 && analysis.pushCount <= 1) {
    return { name: 'NOP', handler: 'array_nop' };
  }
  if (analysis.hasModulo && analysis.popCount === 0 && analysis.pushCount === 0) {
    return { name: 'NOP', handler: 'modulo_nop' };
  }
  if (analysis.hasSwitchInside && !analysis.hasEval) {
    return { name: 'NOP', handler: 'switch_nop' };
  }
  
  return { name: 'UNKNOWN', handler: 'unknown' };
}

function interpretBytecode(bytecode, opcodeTable, opcodeSemantics, mutationOpcode, warnings) {
  const bytes = Array.from(bytecode);
  const stack = [];
  const trace = [];
  const extractedStrings = [];
  let decryptedBytecode = null;
  
  let offset = 0;
  let opcodeTableCopy = new Map(opcodeTable);
  const maxOps = 5000;
  let opCount = 0;

  function readVarint() {
    let value = 0;
    let shift = 0;
    while (offset < bytes.length) {
      const byte = bytes[offset++];
      value |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return value;
      shift += 7;
    }
    return value;
  }

  function xorDecode(data, key) {
    const result = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      result[i] = data[i] ^ (key[0] || 0);
    }
    try {
      return new TextDecoder().decode(result);
    } catch {
      return '';
    }
  }

  while (offset < bytes.length && opCount < maxOps) {
    opCount++;
    const startOffset = offset;
    const opcode = bytes[offset++];

    if (opcode === mutationOpcode) {
      const mode = bytes[offset++];
      const count = bytes[offset++];
      const indices = [];
      for (let i = 0; i < count; i++) {
        indices.push(bytes[offset++]);
      }
      
      const oldValues = indices.map(i => opcodeTableCopy.get(i));
      
      switch (mode) {
        case 0:
          for (let i = 0; i < count - 1; i += 2) {
            opcodeTableCopy.set(indices[i], oldValues[i + 1]);
            opcodeTableCopy.set(indices[i + 1], oldValues[i]);
          }
          break;
        case 1:
          const last = oldValues[count - 1];
          for (let i = count - 1; i > 0; i--) {
            opcodeTableCopy.set(indices[i], oldValues[i - 1]);
          }
          opcodeTableCopy.set(indices[0], last);
          break;
        case 2:
          break;
      }
      trace.push({ offset: startOffset, name: 'MUTATE', detail: `mode=${mode} count=${count}` });
      continue;
    }

    const opName = opcodeTableCopy.get(opcode);
    if (!opName) {
      trace.push({ offset: startOffset, name: 'UNKNOWN', detail: `opcode ${opcode}` });
      continue;
    }

    const semantic = opcodeSemantics.get(opName) || { name: 'UNKNOWN', handler: 'unknown' };

    switch (semantic.name) {
      case 'PUSH': {
        const length = readVarint();
        const data = bytes.slice(offset, offset + length);
        offset += length;
        stack.push(new Uint8Array(data));
        trace.push({ offset: startOffset, name: 'PUSH', detail: `${length} bytes` });
        break;
      }

      case 'POP': {
        if (stack.length > 0) stack.pop();
        trace.push({ offset: startOffset, name: 'POP', detail: '' });
        break;
      }

      case 'DUP': {
        if (stack.length > 0) {
          stack.push(new Uint8Array(stack[stack.length - 1]));
        }
        trace.push({ offset: startOffset, name: 'DUP', detail: '' });
        break;
      }

      case 'DUP2': {
        if (stack.length > 1) {
          stack.push(new Uint8Array(stack[stack.length - 2]));
        }
        trace.push({ offset: startOffset, name: 'DUP2', detail: '' });
        break;
      }

      case 'ROT3': {
        if (stack.length >= 3) {
          const a = stack.pop();
          const b = stack.pop();
          const c = stack.pop();
          stack.push(a);
          stack.push(c);
          stack.push(b);
        }
        trace.push({ offset: startOffset, name: 'ROT3', detail: '' });
        break;
      }

      case 'SWAP': {
        if (stack.length >= 2) {
          const a = stack.pop();
          const b = stack.pop();
          stack.push(a);
          stack.push(b);
        }
        trace.push({ offset: startOffset, name: 'SWAP', detail: '' });
        break;
      }

      case 'ADD': {
        if (stack.length >= 2) {
          const a = stack.pop();
          const b = stack.pop();
          const result = new Uint8Array(1);
          result[0] = ((b[0] || 0) + (a[0] || 0)) & 255;
          stack.push(result);
        }
        trace.push({ offset: startOffset, name: 'ADD', detail: '' });
        break;
      }

      case 'XOR': {
        if (stack.length >= 2) {
          const a = stack.pop();
          const b = stack.pop();
          const minLen = Math.min(a.length, b.length);
          const result = new Uint8Array(minLen);
          for (let i = 0; i < minLen; i++) {
            result[i] = a[i] ^ b[i];
          }
          stack.push(result);
        }
        trace.push({ offset: startOffset, name: 'XOR', detail: '' });
        break;
      }

      case 'EVAL': {
        if (stack.length > 0) {
          const data = stack.pop();
          try {
            const decoded = new TextDecoder().decode(data);
            extractedStrings.push(decoded);
            trace.push({ offset: startOffset, name: 'EVAL', detail: `${decoded.length} chars` });
          } catch {
            trace.push({ offset: startOffset, name: 'EVAL', detail: 'decode failed' });
          }
        }
        break;
      }

      case 'DECODE': {
        if (stack.length > 0) {
          const data = stack.pop();
          try {
            const decoded = new TextDecoder().decode(data);
            stack.push(new TextEncoder().encode(decoded));
            trace.push({ offset: startOffset, name: 'DECODE', detail: `${decoded.length} chars` });
          } catch {
            trace.push({ offset: startOffset, name: 'DECODE', detail: 'failed' });
          }
        }
        break;
      }

      case 'DECRYPT': {
        if (stack.length >= 12) {
          try {
            const xorKey = stack.pop();
            const strings = [];
            for (let i = 0; i < 8; i++) {
              strings.push(xorDecode(stack.pop(), xorKey));
            }
            
            const rawKey = stack.pop();
            const iv = stack.pop();
            const cipherPart1 = stack.pop();
            const cipherPart2 = stack.pop();
            
            const ciphertext = new Uint8Array(cipherPart1.length + cipherPart2.length);
            ciphertext.set(cipherPart1);
            ciphertext.set(cipherPart2, cipherPart1.length);
            
            trace.push({ offset: startOffset, name: 'DECRYPT', detail: `key=${rawKey.length}B iv=${iv.length}B cipher=${ciphertext.length}B` });
            
            try {
              let cipherName = rawKey.length === 16 ? 'aes-128-gcm' : rawKey.length === 24 ? 'aes-192-gcm' : 'aes-256-gcm';
              const authTagLength = 16;
              const actualCiphertext = ciphertext.slice(0, -authTagLength);
              const authTag = ciphertext.slice(-authTagLength);
              
              const decipher = crypto.createDecipheriv(cipherName, Buffer.from(rawKey), Buffer.from(iv));
              decipher.setAuthTag(Buffer.from(authTag));
              
              const decrypted = Buffer.concat([
                decipher.update(Buffer.from(actualCiphertext)),
                decipher.final()
              ]);
              
              decryptedBytecode = new Uint8Array(decrypted);
              warnings.push(`Decrypted ${decryptedBytecode.length} bytes!`);
              
              const innerResult = interpretBytecode(decryptedBytecode, opcodeTableCopy, opcodeSemantics, mutationOpcode, warnings);
              extractedStrings.push(...innerResult.extractedStrings);
              trace.push(...innerResult.trace.map(t => ({ ...t, name: `[INNER] ${t.name}` })));
            } catch (cryptoErr) {
              warnings.push(`Crypto: ${cryptoErr.message}`);
            }
          } catch (e) {
            trace.push({ offset: startOffset, name: 'DECRYPT', detail: `error: ${e.message}` });
          }
        } else {
          trace.push({ offset: startOffset, name: 'DECRYPT', detail: `need 12 items, have ${stack.length}` });
        }
        break;
      }

      case 'NOP': {
        trace.push({ offset: startOffset, name: 'NOP', detail: semantic.handler });
        break;
      }

      default: {
        trace.push({ offset: startOffset, name: 'UNKNOWN', detail: opName });
        break;
      }
    }
  }

  return { trace, extractedStrings, decryptedBytecode, finalStack: stack };
}
