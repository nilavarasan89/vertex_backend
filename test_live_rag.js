const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '.env') });

const secret = process.env.INTERNAL_SERVICE_SECRET;
const aiUrl = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';

async function testLiveRag() {
  console.log(`Testing live RAG query on ${aiUrl}/rag/query ...`);
  const reqBody = {
    conversation_id: 'conv-test-123',
    document_id: 'doc-test-456',
    question: 'What is the revenue target for Q4?',
    chunks: [
      {
        id: 'chunk-1',
        chunk_index: 0,
        page_number: 1,
        heading: 'Executive Financial Summary',
        content: 'The executive board approved a Q4 revenue target of $15.5 million with 22% operating margin.'
      },
      {
        id: 'chunk-2',
        chunk_index: 1,
        page_number: 2,
        heading: 'Operations',
        content: 'Warehouse facilities in Mumbai and Chennai will support increased fulfillment.'
      }
    ]
  };

  try {
    const res = await fetch(`${aiUrl}/rag/query`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': secret,
        'X-User-Id': 'user-test-789'
      },
      body: JSON.stringify(reqBody)
    });

    console.log(`Status: ${res.status} ${res.statusText}`);
    const data = await res.json();
    console.log('--- Response Data ---');
    console.log(`Answer: "${data.answer?.trim()}"`);
    console.log(`Model: ${data.model_name} | Provider: ${data.provider} | Grounded: ${data.grounded}`);
    console.log(`Tokens used: ${data.tokens_used} | Retrieved chunks: ${data.retrieved_chunk_count}`);
    console.log('Citations:', JSON.stringify(data.citations, null, 2));
  } catch (err) {
    console.error('Error testing RAG query:', err.message);
  }
}

testLiveRag();
