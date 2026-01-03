import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

export function vmAnalysisTransformer(ast) {
  let changes = 0;
  const warnings = [];
  
  const patterns = {
    hasStringArray: false,
    hasOpcodeTable: false,
    hasBytecodeDecoder: false,
    hasAntiDebug: false,
    hasTimingCheck: false,
    vmFunctionName: null,
    bytecodeString: null
  };

  const vmInfo = {
    opcodeTable: null,
    bytecodePayload: null,
    vmFunctionName: null
  };

  traverse(ast, {
    ObjectExpression(path) {
      const { node } = path;
      const properties = node.properties;
      
      let aetherKeyCount = 0;
      let numericKeyCount = 0;
      const opcodeMap = new Map();
      
      for (const prop of properties) {
        if (t.isObjectProperty(prop)) {
          if (t.isNumericLiteral(prop.key)) {
            numericKeyCount++;
            if (t.isStringLiteral(prop.value) && /^a_[a-fA-F0-9]+$/.test(prop.value.value)) {
              aetherKeyCount++;
              opcodeMap.set(prop.key.value, prop.value.value);
            }
          }
        }
      }
      
      if (aetherKeyCount > 5 || (numericKeyCount > 10 && aetherKeyCount > 0)) {
        patterns.hasOpcodeTable = true;
        if (numericKeyCount > 5 && aetherKeyCount > 5) {
          vmInfo.opcodeTable = {
            name: path.parent && t.isVariableDeclarator(path.parent) ? path.parent.id.name : null,
            map: opcodeMap,
            size: numericKeyCount
          };
        }
        changes++;
      }
    },

    VariableDeclarator(path) {
      const { node } = path;
      
      if (t.isArrayExpression(node.init)) {
        const elements = node.init.elements;
        if (elements.length > 3 && elements.every(el => t.isStringLiteral(el))) {
          patterns.hasStringArray = true;
        }
      }

      if (t.isStringLiteral(node.init) && node.init.value === 'debugger') {
        patterns.hasAntiDebug = true;
      }
    },

    CallExpression(path) {
      const { node } = path;
      
      if (t.isIdentifier(node.callee) && node.callee.name === 'atob') {
        if (node.arguments.length === 1 && t.isStringLiteral(node.arguments[0])) {
          patterns.hasBytecodeDecoder = true;
          patterns.bytecodeString = node.arguments[0].value;
          
          try {
            const decoded = Buffer.from(node.arguments[0].value, 'base64');
            vmInfo.bytecodePayload = {
              base64: node.arguments[0].value,
              bytes: Array.from(decoded),
              size: decoded.length
            };
            changes++;
          } catch {}
        }
      }

      if (t.isMemberExpression(node.callee)) {
        const obj = node.callee.object;
        const prop = node.callee.property;
        
        if (t.isIdentifier(obj) && obj.name === 'performance' &&
            t.isIdentifier(prop) && prop.name === 'now') {
          patterns.hasTimingCheck = true;
        }

        if (t.isIdentifier(obj) && obj.name === 'console' &&
            t.isIdentifier(prop) && prop.name === 'clear') {
          patterns.hasAntiDebug = true;
        }
      }
    },

    ForStatement(path) {
      const { node } = path;
      
      if (t.isBinaryExpression(node.test) && 
          t.isNumericLiteral(node.test.right) && 
          node.test.right.value > 10000) {
        patterns.hasAntiDebug = true;
        
        if (t.isBlockStatement(node.body) && node.body.body.length === 0) {
          path.remove();
          changes++;
        }
      }
    },

    WhileStatement(path) {
      const { node } = path;
      
      if (t.isBooleanLiteral(node.test) && node.test.value === true) {
        if (t.isBlockStatement(node.body) && node.body.body.length === 0) {
          patterns.hasAntiDebug = true;
          path.remove();
          changes++;
        }
      }
    },

    IfStatement(path) {
      const { node } = path;
      
      if (t.isBinaryExpression(node.test)) {
        const { left, right, operator } = node.test;
        
        if ((operator === '>' || operator === '>=') &&
            t.isBinaryExpression(left) &&
            t.isNumericLiteral(right) &&
            (right.value === 100 || right.value === 500 || right.value === 25)) {
          
          if (t.isBlockStatement(node.consequent)) {
            const body = node.consequent.body;
            if (body.length === 1) {
              const stmt = body[0];
              if (t.isForStatement(stmt) && t.isBlockStatement(stmt.body) && 
                  stmt.body.body.length === 0) {
                patterns.hasAntiDebug = true;
                path.remove();
                changes++;
              }
            }
          }
        }
      }
    },

    AssignmentExpression(path) {
      const { node } = path;
      
      if (t.isMemberExpression(node.left) && 
          t.isIdentifier(node.left.object) && 
          node.left.object.name === 'globalThis') {
        
        const propName = node.left.property;
        if (t.isIdentifier(propName) && propName.name.startsWith('_vm_')) {
          patterns.vmFunctionName = propName.name;
          vmInfo.vmFunctionName = propName.name;
          changes++;
        }
      }
    },

    ExpressionStatement(path) {
      const { node } = path;
      
      if (t.isCallExpression(node.expression)) {
        const call = node.expression;
        if (t.isMemberExpression(call.callee) &&
            t.isIdentifier(call.callee.object) && call.callee.object.name === 'console' &&
            t.isIdentifier(call.callee.property) && call.callee.property.name === 'clear') {
          path.remove();
          changes++;
        }
      }
    }
  });

  const detectedPatterns = Object.entries(patterns)
    .filter(([key, value]) => value === true || (typeof value === 'string' && value))
    .map(([key]) => key);

  if (detectedPatterns.length > 0) {
    warnings.push(`Detected Aether PS VM patterns: ${detectedPatterns.join(', ')}`);
  }

  if (patterns.hasBytecodeDecoder) {
    warnings.push('VM bytecode detected - full decompilation requires manual analysis');
  }

  if (vmInfo.bytecodePayload) {
    const extracted = extractStringsFromBytecode(vmInfo.bytecodePayload.bytes);
    if (extracted.length > 0) {
      warnings.push(`Extracted ${extracted.length} potential strings from bytecode`);
      for (const str of extracted.slice(0, 5)) {
        if (str.length > 0 && str.length < 100) {
          warnings.push(`  Found string: "${str}"`);
        }
      }
      if (extracted.length > 5) {
        warnings.push(`  ... and ${extracted.length - 5} more`);
      }
    }
  }

  if (vmInfo.opcodeTable && vmInfo.bytecodePayload) {
    const analysis = analyzeVMBytecode(vmInfo);
    warnings.push(`VM Analysis: ${vmInfo.opcodeTable.size} opcodes, ${vmInfo.bytecodePayload.size} bytes bytecode`);
    
    if (analysis.insights) {
      warnings.push(...analysis.insights);
    }
    
    if (analysis.operationBreakdown) {
      warnings.push('Operation breakdown: ' + analysis.operationBreakdown);
    }
  }

  if (vmInfo.vmFunctionName) {
    traverse(ast, {
      CallExpression(path) {
        const { node } = path;
        
        if (t.isMemberExpression(node.callee) &&
            t.isIdentifier(node.callee.object) && node.callee.object.name === 'globalThis' &&
            t.isIdentifier(node.callee.property) && node.callee.property.name === vmInfo.vmFunctionName) {
          
          warnings.push('VM execution detected - code is virtualized');
          warnings.push(`VM entry point: globalThis.${vmInfo.vmFunctionName}()`);
        }
        
        if (t.isIdentifier(node.callee) && node.callee.name === vmInfo.vmFunctionName) {
          warnings.push('VM execution detected (direct call)');
        }
      }
    });
  }

  return { changes, warnings };
}

function analyzeVMBytecode(vmInfo) {
  const insights = [];
  const bytes = vmInfo.bytecodePayload.bytes;
  
  const opcodeFreq = new Map();
  for (const byte of bytes) {
    opcodeFreq.set(byte, (opcodeFreq.get(byte) || 0) + 1);
  }
  
  const sortedOpcodes = [...opcodeFreq.entries()].sort((a, b) => b[1] - a[1]);
  
  const opcodeTable = vmInfo.opcodeTable.map;
  const knownOpcodes = new Map();
  
  for (const [byte, count] of sortedOpcodes) {
    if (opcodeTable.has(byte)) {
      const opName = opcodeTable.get(byte);
      knownOpcodes.set(opName, (knownOpcodes.get(opName) || 0) + count);
    }
  }
  
  const uniqueOps = [...knownOpcodes.keys()];
  if (uniqueOps.length > 0) {
    insights.push(`${uniqueOps.length} unique VM operations used`);
  }

  const patterns = detectBytePatterns(bytes);
  if (patterns.length > 0) {
    insights.push(...patterns);
  }

  const sortedKnown = [...knownOpcodes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const breakdown = sortedKnown.map(([op, count]) => `${op}:${count}`).join(', ');
  
  return { 
    insights,
    operationBreakdown: breakdown || 'N/A'
  };
}

function detectBytePatterns(bytes) {
  const patterns = [];
  
  let stringLikeSequences = 0;
  let currentRun = 0;
  for (const byte of bytes) {
    if (byte >= 32 && byte <= 126) {
      currentRun++;
    } else {
      if (currentRun >= 4) {
        stringLikeSequences++;
      }
      currentRun = 0;
    }
  }
  if (currentRun >= 4) stringLikeSequences++;
  
  if (stringLikeSequences > 0) {
    patterns.push(`${stringLikeSequences} potential string sequences in bytecode`);
  }
  
  return patterns;
}

function extractStringsFromBytecode(bytes) {
  const strings = [];
  
  let i = 0;
  while (i < bytes.length) {
    let currentString = '';
    let startIndex = i;
    
    while (i < bytes.length && bytes[i] >= 32 && bytes[i] <= 126) {
      currentString += String.fromCharCode(bytes[i]);
      i++;
    }
    
    if (currentString.length >= 3) {
      strings.push(currentString);
    }
    
    if (i === startIndex) {
      i++;
    }
  }
  
  for (let key = 0; key < 256; key++) {
    const xored = bytes.map(b => b ^ key);
    let xorString = '';
    let printableCount = 0;
    
    for (const b of xored.slice(0, 50)) {
      if (b >= 32 && b <= 126) {
        xorString += String.fromCharCode(b);
        printableCount++;
      } else if (b === 0) {
        break;
      } else {
        xorString = '';
        break;
      }
    }
    
    if (xorString.length >= 5 && printableCount / xorString.length > 0.8) {
      strings.push(`[XOR key ${key}] ${xorString}`);
    }
  }
  
  return strings;
}
