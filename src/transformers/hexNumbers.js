import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

export function hexNumberTransformer(ast) {
  let changes = 0;

  traverse(ast, {
    NumericLiteral(path) {
      const { node } = path;
      if (node.extra && node.extra.raw && node.extra.raw.startsWith('0x')) {
        delete node.extra;
        changes++;
      }
    },

    UnaryExpression(path) {
      const { node } = path;
      if (node.operator === '-' && t.isNumericLiteral(node.argument)) {
        const value = -node.argument.value;
        path.replaceWith(t.numericLiteral(value));
        changes++;
      }
    },

    BinaryExpression(path) {
      const { node } = path;
      const { left, right, operator } = node;

      if (t.isNumericLiteral(left) && t.isNumericLiteral(right)) {
        let result;
        switch (operator) {
          case '+': result = left.value + right.value; break;
          case '-': result = left.value - right.value; break;
          case '*': result = left.value * right.value; break;
          case '/': result = left.value / right.value; break;
          case '%': result = left.value % right.value; break;
          case '|': result = left.value | right.value; break;
          case '&': result = left.value & right.value; break;
          case '^': result = left.value ^ right.value; break;
          case '<<': result = left.value << right.value; break;
          case '>>': result = left.value >> right.value; break;
          case '>>>': result = left.value >>> right.value; break;
          default: return;
        }

        if (Number.isFinite(result) && Number.isSafeInteger(result)) {
          path.replaceWith(t.numericLiteral(result));
          changes++;
        }
      }
    }
  });

  return { changes };
}
