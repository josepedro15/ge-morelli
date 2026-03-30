
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

async function testEndpoint() {
    console.log("Testing POST http://localhost:3000/api/chat ...");

    try {
        const response = await fetch('http://localhost:3000/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                messages: [{ role: 'user', content: 'Olá, teste de conexão.' }],
                userId: 'test-user',
                sessionId: 'test-session'
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`HTTP ${response.status}: ${errText}`);
        }

        const text = await response.text();
        console.log("--- Response (sample) ---");
        console.log(text.substring(0, 200) + (text.length > 200 ? '...' : ''));
        console.log("\n✅ API Integration Test Passed");

    } catch (error: any) {
        console.error("\n❌ API Test Failed:", error.message);
    }
}

testEndpoint();
