import _traverse from '@babel/traverse';
import * as t from '@babel/types';

const traverse = _traverse.default || _traverse;

const hexVarPattern = /^_0x[a-fA-F0-9]+$/;
const aetherVarPattern = /^a_[a-fA-F0-9]+$/;
const underscoreNumPattern = /^_\d+$/;

export function variableRenamer(ast) {
  let changes = 0;
  const renameMap = new Map();
  
  const counters = {
    var: 1,
    func: 1,
    param: 1,
    arr: 1,
    obj: 1,
    class: 1
  };

  function shouldRename(name) {
    return hexVarPattern.test(name) || 
           aetherVarPattern.test(name) || 
           underscoreNumPattern.test(name) ||
           (name.startsWith('_0x') && name.length > 6);
  }

  function generateName(type) {
    const counter = counters[type]++;
    switch (type) {
      case 'func':
        return `func_${counter}`;
      case 'param':
        return `param_${counter}`;
      case 'arr':
        return `arr_${counter}`;
      case 'obj':
        return `obj_${counter}`;
      case 'class':
        return `Class_${counter}`;
      default:
        return `var_${counter}`;
    }
  }

  function determineType(binding) {
    if (!binding || !binding.path) return 'var';
    
    const node = binding.path.node;
    
    if (t.isFunctionDeclaration(node) || 
        (t.isVariableDeclarator(node) && 
         (t.isFunctionExpression(node.init) || t.isArrowFunctionExpression(node.init)))) {
      return 'func';
    }
    
    if (t.isVariableDeclarator(node) && t.isArrayExpression(node.init)) {
      return 'arr';
    }
    
    if (t.isVariableDeclarator(node) && t.isObjectExpression(node.init)) {
      return 'obj';
    }
    
    if (t.isClassDeclaration(node)) {
      return 'class';
    }
    
    return 'var';
  }

  traverse(ast, {
    Identifier(path) {
      const { node, parent } = path;
      const name = node.name;

      if (!shouldRename(name)) return;

      if (t.isMemberExpression(parent) && parent.property === node && !parent.computed) {
        return;
      }

      if (t.isObjectProperty(parent) && parent.key === node && !parent.computed) {
        return;
      }

      if (t.isObjectMethod(parent) && parent.key === node) {
        return;
      }

      const binding = path.scope.getBinding(name);
      
      if (!binding) return;

      if (!renameMap.has(name)) {
        const type = determineType(binding);
        const newName = generateName(type);
        renameMap.set(name, newName);
      }

      const newName = renameMap.get(name);
      binding.path.scope.rename(name, newName);
      changes++;
    }
  });

  traverse(ast, {
    'FunctionDeclaration|FunctionExpression|ArrowFunctionExpression'(path) {
      const params = path.node.params;
      
      for (const param of params) {
        if (t.isIdentifier(param) && shouldRename(param.name)) {
          const name = param.name;
          
          if (!renameMap.has(name)) {
            const newName = `param_${counters.param++}`;
            renameMap.set(name, newName);
          }
          
          const newName = renameMap.get(name);
          path.scope.rename(name, newName);
          changes++;
        }
      }
    }
  });

  return { changes };
}
