import * as parser from '@babel/parser';
import _generate from '@babel/generator';

const generate = _generate.default || _generate;

import { hexNumberTransformer } from './transformers/hexNumbers.js';
import { booleanTransformer } from './transformers/booleans.js';
import { stringArrayTransformer } from './transformers/stringArray.js';
import { memberExpressionTransformer } from './transformers/memberExpressions.js';
import { controlFlowTransformer } from './transformers/controlFlow.js';
import { deadCodeTransformer } from './transformers/deadCode.js';
import { variableRenamer } from './transformers/variableRenamer.js';
import { vmAnalysisTransformer } from './transformers/vmAnalysis.js';
import { antiDebugTransformer } from './transformers/antiDebug.js';
import { xorDecoderTransformer } from './transformers/xorDecoder.js';
import { vmInterpreterTransformer } from './transformers/vmInterpreter.js';

export class Deobfuscator {
  constructor(options = {}) {
    this.options = {
      verbose: false,
      renameVariables: true,
      ...options
    };
    this.stats = {};
    this.warnings = [];
  }

  log(message) {
    if (this.options.verbose) {
      console.log(`[DEBUG] ${message}`);
    }
  }

  async deobfuscate(code) {
    this.stats = {};
    this.warnings = [];

    let ast;
    try {
      ast = parser.parse(code, {
        sourceType: 'unambiguous',
        plugins: ['jsx', 'typescript', 'classProperties', 'optionalChaining', 'nullishCoalescingOperator']
      });
    } catch (parseError) {
      throw new Error(`Failed to parse JavaScript code: ${parseError.message}`);
    }

    const transformers = [
      { name: 'VM Analysis', fn: vmAnalysisTransformer },
      { name: 'VM Interpreter', fn: vmInterpreterTransformer },
      { name: 'Anti-Debug Remover', fn: antiDebugTransformer },
      { name: 'XOR String Decoder', fn: xorDecoderTransformer },
      { name: 'String Array Decoder', fn: stringArrayTransformer },
      { name: 'Hex Number Simplifier', fn: hexNumberTransformer },
      { name: 'Boolean Simplifier', fn: booleanTransformer },
      { name: 'Member Expression Simplifier', fn: memberExpressionTransformer },
      { name: 'Control Flow Simplifier', fn: controlFlowTransformer },
      { name: 'Dead Code Remover', fn: deadCodeTransformer },
    ];

    if (this.options.renameVariables) {
      transformers.push({ name: 'Variable Renamer', fn: variableRenamer });
    }

    let totalTransformations = 0;
    let extractedVMCode = null;

    for (const { name, fn } of transformers) {
      this.log(`Applying: ${name}`);
      const result = fn(ast, this);
      
      if (result.changes !== undefined) {
        this.stats[name] = result.changes;
        totalTransformations += result.changes;
      }
      
      if (result.warnings) {
        this.warnings.push(...result.warnings);
      }
      
      if (result.extractedCode && result.extractedCode.length > 0) {
        const longest = result.extractedCode.reduce((a, b) => a.length > b.length ? a : b, '');
        if (longest.length > 50) {
          extractedVMCode = longest;
        }
      }
    }

    if (extractedVMCode) {
      try {
        const extractedAst = parser.parse(extractedVMCode, {
          sourceType: 'unambiguous',
          plugins: ['jsx', 'typescript', 'classProperties', 'optionalChaining', 'nullishCoalescingOperator']
        });
        
        ast = extractedAst;
        this.warnings.push(`Replaced VM wrapper with extracted original code (${extractedVMCode.length} chars)`);
        
        const cleanupTransformers = [
          { name: 'Hex Number Simplifier', fn: hexNumberTransformer },
          { name: 'Boolean Simplifier', fn: booleanTransformer },
          { name: 'Member Expression Simplifier', fn: memberExpressionTransformer },
          { name: 'Dead Code Remover', fn: deadCodeTransformer },
        ];
        
        if (this.options.renameVariables) {
          cleanupTransformers.push({ name: 'Variable Renamer', fn: variableRenamer });
        }
        
        for (const { name, fn } of cleanupTransformers) {
          const result = fn(ast, this);
          if (result.changes) totalTransformations += result.changes;
        }
      } catch (e) {
        this.warnings.push(`Could not parse extracted code: ${e.message}`);
      }
    }

    const output = generate(ast, {
      comments: true,
      compact: false,
      concise: false
    });

    return {
      code: output.code,
      transformationsApplied: totalTransformations,
      stats: this.stats,
      warnings: this.warnings
    };
  }
}
