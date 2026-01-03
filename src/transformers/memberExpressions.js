import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

const validIdentifierRegex = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/;

export function memberExpressionTransformer(ast) {
  let changes = 0;

  traverse(ast, {
    MemberExpression(path) {
      const { node } = path;

      if (node.computed && t.isStringLiteral(node.property)) {
        const propName = node.property.value;
        
        if (validIdentifierRegex.test(propName) && !isReservedWord(propName)) {
          node.computed = false;
          node.property = t.identifier(propName);
          changes++;
        }
      }
    },

    ObjectProperty(path) {
      const { node } = path;

      if (node.computed && t.isStringLiteral(node.key)) {
        const keyName = node.key.value;
        
        if (validIdentifierRegex.test(keyName) && !isReservedWord(keyName)) {
          node.computed = false;
          node.key = t.identifier(keyName);
          changes++;
        }
      }

      if (!node.computed && t.isStringLiteral(node.key)) {
        const keyName = node.key.value;
        
        if (validIdentifierRegex.test(keyName) && !isReservedWord(keyName)) {
          node.key = t.identifier(keyName);
          changes++;
        }
      }
    }
  });

  return { changes };
}

function isReservedWord(word) {
  const reserved = [
    'break', 'case', 'catch', 'continue', 'debugger', 'default', 'delete',
    'do', 'else', 'finally', 'for', 'function', 'if', 'in', 'instanceof',
    'new', 'return', 'switch', 'this', 'throw', 'try', 'typeof', 'var',
    'void', 'while', 'with', 'class', 'const', 'enum', 'export', 'extends',
    'import', 'super', 'implements', 'interface', 'let', 'package', 'private',
    'protected', 'public', 'static', 'yield', 'null', 'true', 'false'
  ];
  return reserved.includes(word);
}
