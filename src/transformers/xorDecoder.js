import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

export function xorDecoderTransformer(ast) {
  let changes = 0;
  const xorDecoders = new Set();

  traverse(ast, {
    VariableDeclarator(path) {
      const { node } = path;
      
      if (!t.isIdentifier(node.id)) return;
      if (!t.isArrowFunctionExpression(node.init) && !t.isFunctionExpression(node.init)) return;
      
      const func = node.init;
      const funcName = node.id.name;
      
      let hasTextDecoder = false;
      let hasXor = false;
      let hasMap = false;
      
      traverse(func.body, {
        NewExpression(innerPath) {
          if (t.isIdentifier(innerPath.node.callee) && 
              innerPath.node.callee.name === 'TextDecoder') {
            hasTextDecoder = true;
          }
        },
        BinaryExpression(innerPath) {
          if (innerPath.node.operator === '^') {
            hasXor = true;
          }
        },
        CallExpression(innerPath) {
          if (t.isMemberExpression(innerPath.node.callee) &&
              t.isIdentifier(innerPath.node.callee.property) &&
              innerPath.node.callee.property.name === 'map') {
            hasMap = true;
          }
        },
        noScope: true
      }, path.scope, path);
      
      if (hasTextDecoder && hasXor && hasMap) {
        xorDecoders.add(funcName);
      }
    }
  });

  traverse(ast, {
    CallExpression(path) {
      const { node } = path;
      
      if (t.isIdentifier(node.callee) && xorDecoders.has(node.callee.name)) {
        if (node.arguments.length >= 2) {
          const firstArg = node.arguments[0];
          const secondArg = node.arguments[1];
          
          if (t.isArrayExpression(firstArg) && t.isArrayExpression(secondArg)) {
            const bytes = firstArg.elements
              .filter(el => t.isNumericLiteral(el))
              .map(el => el.value);
            const key = secondArg.elements
              .filter(el => t.isNumericLiteral(el))
              .map(el => el.value);
            
            if (bytes.length > 0 && key.length > 0) {
              try {
                const decoded = bytes.map(b => b ^ key[0]);
                const str = new TextDecoder().decode(new Uint8Array(decoded));
                
                if (isPrintableString(str)) {
                  path.replaceWith(t.stringLiteral(str));
                  changes++;
                }
              } catch {}
            }
          }
        }
      }
    }
  });

  return { changes };
}

function isPrintableString(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      return false;
    }
    if (code > 126 && code < 160) {
      return false;
    }
  }
  return true;
}
