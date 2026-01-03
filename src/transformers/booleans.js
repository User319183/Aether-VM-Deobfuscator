import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

export function booleanTransformer(ast) {
  let changes = 0;

  traverse(ast, {
    UnaryExpression(path) {
      const { node } = path;

      if (node.operator === '!' && t.isUnaryExpression(node.argument) && node.argument.operator === '!') {
        const innerArg = node.argument.argument;
        
        if (t.isArrayExpression(innerArg) && innerArg.elements.length === 0) {
          path.replaceWith(t.booleanLiteral(true));
          changes++;
          return;
        }
        
        if (t.isNumericLiteral(innerArg)) {
          path.replaceWith(t.booleanLiteral(!!innerArg.value));
          changes++;
          return;
        }
        
        if (t.isStringLiteral(innerArg)) {
          path.replaceWith(t.booleanLiteral(!!innerArg.value));
          changes++;
          return;
        }
      }

      if (node.operator === '!' && t.isArrayExpression(node.argument) && node.argument.elements.length === 0) {
        path.replaceWith(t.booleanLiteral(false));
        changes++;
        return;
      }

      if (node.operator === '!' && t.isNumericLiteral(node.argument)) {
        path.replaceWith(t.booleanLiteral(!node.argument.value));
        changes++;
        return;
      }
    },

    ConditionalExpression(path) {
      const { node } = path;
      
      if (t.isBooleanLiteral(node.test)) {
        if (node.test.value) {
          path.replaceWith(node.consequent);
        } else {
          path.replaceWith(node.alternate);
        }
        changes++;
      }
    },

    IfStatement(path) {
      const { node } = path;
      
      if (t.isBooleanLiteral(node.test)) {
        if (node.test.value) {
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
  });

  return { changes };
}
