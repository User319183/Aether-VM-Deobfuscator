import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

export function deadCodeTransformer(ast) {
  let changes = 0;

  traverse(ast, {
    IfStatement(path) {
      const { node } = path;

      if (t.isBinaryExpression(node.test)) {
        const { left, right, operator } = node.test;
        
        if (t.isStringLiteral(left) && t.isStringLiteral(right)) {
          let result;
          switch (operator) {
            case '===':
            case '==':
              result = left.value === right.value;
              break;
            case '!==':
            case '!=':
              result = left.value !== right.value;
              break;
            default:
              return;
          }
          
          if (result) {
            if (t.isBlockStatement(node.consequent)) {
              path.replaceWithMultiple(node.consequent.body);
            } else {
              path.replaceWith(node.consequent);
            }
          } else if (node.alternate) {
            if (t.isBlockStatement(node.alternate)) {
              path.replaceWithMultiple(node.alternate.body);
            } else {
              path.replaceWith(node.alternate);
            }
          } else {
            path.remove();
          }
          changes++;
        }
      }
    },

    ExpressionStatement(path) {
      const { node } = path;
      
      if (t.isLiteral(node.expression) && !t.isStringLiteral(node.expression)) {
        path.remove();
        changes++;
        return;
      }

      if (t.isIdentifier(node.expression)) {
        const binding = path.scope.getBinding(node.expression.name);
        if (!binding || binding.references <= 1) {
          path.remove();
          changes++;
        }
      }
    },

    EmptyStatement(path) {
      path.remove();
      changes++;
    }
  });

  return { changes };
}
