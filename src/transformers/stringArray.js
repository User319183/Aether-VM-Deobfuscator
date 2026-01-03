import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

export function stringArrayTransformer(ast) {
  let changes = 0;
  const stringArrays = new Map();
  const decoderFunctions = new Map();
  const rotationApplied = new Set();

  traverse(ast, {
    VariableDeclarator(path) {
      const { node } = path;
      
      if (t.isArrayExpression(node.init) && t.isIdentifier(node.id)) {
        const elements = node.init.elements;
        if (elements.length > 0 && elements.every(el => t.isStringLiteral(el))) {
          const name = node.id.name;
          const strings = elements.map(el => el.value);
          stringArrays.set(name, { 
            strings: [...strings], 
            originalStrings: [...strings],
            baseOffset: 0
          });
        }
      }
    }
  });

  if (stringArrays.size === 0) {
    return { changes: 0 };
  }

  traverse(ast, {
    ExpressionStatement(path) {
      const { node } = path;
      
      if (t.isCallExpression(node.expression)) {
        const call = node.expression;
        
        if (t.isFunctionExpression(call.callee) && call.arguments.length === 2) {
          const firstArg = call.arguments[0];
          const secondArg = call.arguments[1];
          
          if (t.isIdentifier(firstArg) && stringArrays.has(firstArg.name) && 
              t.isNumericLiteral(secondArg)) {
            const arrayName = firstArg.name;
            if (!rotationApplied.has(arrayName)) {
              const arrayData = stringArrays.get(arrayName);
              const rotationAmount = secondArg.value;
              arrayData.strings = rotateArray([...arrayData.originalStrings], rotationAmount);
              rotationApplied.add(arrayName);
              changes++;
            }
          }
        }
      }
    },

    CallExpression(path) {
      if (t.isExpressionStatement(path.parent)) return;
      
      const { node } = path;
      if (t.isFunctionExpression(node.callee) && node.arguments.length === 2) {
        const firstArg = node.arguments[0];
        const secondArg = node.arguments[1];
        
        if (t.isIdentifier(firstArg) && stringArrays.has(firstArg.name) && 
            t.isNumericLiteral(secondArg)) {
          const arrayName = firstArg.name;
          if (!rotationApplied.has(arrayName)) {
            const arrayData = stringArrays.get(arrayName);
            const rotationAmount = secondArg.value;
            arrayData.strings = rotateArray([...arrayData.originalStrings], rotationAmount);
            rotationApplied.add(arrayName);
            changes++;
          }
        }
      }
    }
  });

  traverse(ast, {
    VariableDeclarator(path) {
      const { node } = path;
      
      if (!t.isIdentifier(node.id)) return;
      if (!t.isFunctionExpression(node.init) && !t.isArrowFunctionExpression(node.init)) return;
      
      const func = node.init;
      const funcName = node.id.name;
      
      if (func.params.length < 1 || func.params.length > 2) return;
      
      let foundArrayRef = null;
      let baseOffset = 0;
      
      const body = t.isBlockStatement(func.body) ? func.body.body : [func.body];
      
      for (const stmt of body) {
        if (t.isExpressionStatement(stmt) && t.isAssignmentExpression(stmt.expression)) {
          const assign = stmt.expression;
          if (t.isIdentifier(assign.left) && t.isBinaryExpression(assign.right)) {
            if (assign.right.operator === '-' && t.isNumericLiteral(assign.right.right)) {
              baseOffset = assign.right.right.value;
            }
          }
        }
        
        if (t.isVariableDeclaration(stmt)) {
          for (const decl of stmt.declarations) {
            if (t.isMemberExpression(decl.init) && t.isIdentifier(decl.init.object)) {
              const objName = decl.init.object.name;
              if (stringArrays.has(objName)) {
                foundArrayRef = objName;
              }
            }
          }
        }
        
        if (t.isReturnStatement(stmt)) {
          if (t.isMemberExpression(stmt.argument) && t.isIdentifier(stmt.argument.object)) {
            const objName = stmt.argument.object.name;
            if (stringArrays.has(objName)) {
              foundArrayRef = objName;
            }
          }
          if (t.isIdentifier(stmt.argument)) {
            for (const [arrayName] of stringArrays) {
              let refsArray = false;
              traverse(func.body, {
                MemberExpression(innerPath) {
                  if (t.isIdentifier(innerPath.node.object) && 
                      innerPath.node.object.name === arrayName) {
                    refsArray = true;
                    innerPath.stop();
                  }
                },
                noScope: true
              }, path.scope, path);
              if (refsArray) {
                foundArrayRef = arrayName;
                break;
              }
            }
          }
        }
      }
      
      if (!foundArrayRef) {
        for (const [arrayName] of stringArrays) {
          try {
            let found = false;
            traverse(func.body, {
              Identifier(innerPath) {
                if (innerPath.node.name === arrayName) {
                  found = true;
                  innerPath.stop();
                }
              },
              noScope: true
            }, path.scope, path);
            if (found) {
              foundArrayRef = arrayName;
              break;
            }
          } catch {}
        }
      }
      
      if (foundArrayRef) {
        const arrayData = stringArrays.get(foundArrayRef);
        arrayData.baseOffset = baseOffset;
        decoderFunctions.set(funcName, {
          arrayName: foundArrayRef,
          baseOffset: baseOffset
        });
      }
    },

    FunctionDeclaration(path) {
      const { node } = path;
      
      if (!t.isIdentifier(node.id)) return;
      if (node.params.length < 1 || node.params.length > 2) return;
      
      const funcName = node.id.name;
      let foundArrayRef = null;
      let baseOffset = 0;
      
      for (const [arrayName] of stringArrays) {
        try {
          let found = false;
          traverse(node.body, {
            Identifier(innerPath) {
              if (innerPath.node.name === arrayName) {
                found = true;
                innerPath.stop();
              }
            },
            noScope: true
          }, path.scope, path);
          if (found) {
            foundArrayRef = arrayName;
            break;
          }
        } catch {}
      }
      
      if (foundArrayRef) {
        decoderFunctions.set(funcName, {
          arrayName: foundArrayRef,
          baseOffset: baseOffset
        });
      }
    }
  });

  traverse(ast, {
    MemberExpression(path) {
      const { node } = path;
      
      if (t.isIdentifier(node.object)) {
        const arrayName = node.object.name;
        
        if (stringArrays.has(arrayName)) {
          const arrayData = stringArrays.get(arrayName);
          let index = null;
          
          if (t.isNumericLiteral(node.property)) {
            index = node.property.value;
          } else if (node.computed && t.isStringLiteral(node.property)) {
            const val = node.property.value;
            index = val.startsWith('0x') ? parseInt(val, 16) : parseInt(val, 10);
          }
          
          if (index !== null && !isNaN(index) && 
              index >= 0 && index < arrayData.strings.length) {
            path.replaceWith(t.stringLiteral(arrayData.strings[index]));
            changes++;
          }
        }
      }
    },

    CallExpression(path) {
      const { node } = path;
      
      if (t.isIdentifier(node.callee) && decoderFunctions.has(node.callee.name)) {
        const decoderInfo = decoderFunctions.get(node.callee.name);
        const arrayData = stringArrays.get(decoderInfo.arrayName);
        
        if (arrayData && node.arguments.length >= 1) {
          let index = null;
          const arg = node.arguments[0];
          
          if (t.isNumericLiteral(arg)) {
            index = arg.value;
          } else if (t.isStringLiteral(arg)) {
            const val = arg.value;
            index = val.startsWith('0x') ? parseInt(val, 16) : parseInt(val, 10);
          }
          
          if (index !== null && !isNaN(index)) {
            const adjustedIndex = index - decoderInfo.baseOffset;
            
            if (adjustedIndex >= 0 && adjustedIndex < arrayData.strings.length) {
              path.replaceWith(t.stringLiteral(arrayData.strings[adjustedIndex]));
              changes++;
            }
          }
        }
      }
    }
  });

  return { changes };
}

function rotateArray(arr, times) {
  const n = arr.length;
  if (n === 0) return arr;
  
  const effectiveRotations = ((times % n) + n) % n;
  
  for (let i = 0; i < effectiveRotations; i++) {
    arr.push(arr.shift());
  }
  
  return arr;
}
