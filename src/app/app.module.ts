import { NgModule } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { ReactiveFormsModule } from '@angular/forms';
import { HttpClientModule } from '@angular/common/http';

import { AppComponent } from './app.component';
import { SwapFormComponent } from './components/swap-form/swap-form.component';

@NgModule({
  declarations: [
    AppComponent,
    SwapFormComponent,
  ],
  imports: [
    BrowserModule,
    ReactiveFormsModule,  // needed for FormBuilder and form validation
    HttpClientModule,     // needed for HttpClient in SwapService (real integration)
  ],
  bootstrap: [AppComponent],
})
export class AppModule {}
